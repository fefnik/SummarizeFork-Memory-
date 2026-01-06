import { getStringHash, debounce, waitUntilCondition, extractAllWords, isTrueBoolean } from '/scripts/utils.js';
import { getContext, getApiUrl, extension_settings, doExtrasFetch, modules, renderExtensionTemplateAsync } from '/scripts/extensions.js';
import {
    activateSendButtons,
    deactivateSendButtons,
    animation_duration,
    eventSource,
    event_types,
    extension_prompt_roles,
    extension_prompt_types,
    generateQuietPrompt,
    is_send_press,
    saveSettingsDebounced,
    substituteParamsExtended,
    generateRaw,
    getMaxContextSize,
    setExtensionPrompt,
    streamingProcessor,
    animation_easing,
} from '/scripts/script.js';
import { is_group_generating, selected_group } from '/scripts/group-chats.js';
import { loadMovingUIState, power_user } from '/scripts/power-user.js';
import { dragElement } from '/scripts/RossAscends-mods.js';
import { getTextTokens, getTokenCountAsync, tokenizers } from '/scripts/tokenizers.js';
import { debounce_timeout } from '/scripts/constants.js';
import { SlashCommandParser } from '/scripts/slash-commands/SlashCommandParser.js';
import { SlashCommand } from '/scripts/slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandArgument, SlashCommandNamedArgument } from '/scripts/slash-commands/SlashCommandArgument.js';
import { macros, MacroCategory } from '/scripts/macros/macro-system.js';
import { countWebLlmTokens, generateWebLlmChatPrompt, getWebLlmContextSize, isWebLlmSupported } from '/scripts/extensions/shared.js';
import { commonEnumProviders } from '/scripts/slash-commands/SlashCommandCommonEnumsProvider.js';
import { removeReasoningFromString } from '/scripts/reasoning.js';
import { MacrosParser } from '/scripts/macros.js';
export { MODULE_NAME };

const MODULE_NAME = '1_memory';

let lastMessageHash = null;
let lastMessageId = null;
let inApiCall = false;

/**
 * Count the number of tokens in the provided text.
 * @param {string} text Text to count tokens for
 * @param {number} padding Number of additional tokens to add to the count
 * @returns {Promise<number>} Number of tokens in the text
 */
async function countSourceTokens(text, padding = 0) {
    if (extension_settings.memory.source === summary_sources.webllm) {
        const count = await countWebLlmTokens(text);
        return count + padding;
    }

    if (extension_settings.memory.source === summary_sources.extras) {
        const count = getTextTokens(tokenizers.GPT2, text).length;
        return count + padding;
    }

    return await getTokenCountAsync(text, padding);
}

async function getSourceContextSize() {
    const overrideLength = extension_settings.memory.overrideResponseLength;

    if (extension_settings.memory.source === summary_sources.webllm) {
        const maxContext = await getWebLlmContextSize();
        return overrideLength > 0 ? (maxContext - overrideLength) : Math.round(maxContext * 0.75);
    }

    if (extension_settings.source === summary_sources.extras) {
        return 1024 - 64;
    }

    return getMaxContextSize(overrideLength);
}

const formatMemoryValue = function (value) {
    if (!value) {
        return '';
    }

    value = value.trim();

    if (extension_settings.memory.template) {
        return substituteParamsExtended(extension_settings.memory.template, { summary: value });
    } else {
        return `Summary: ${value}`;
    }
};

const saveChatDebounced = debounce(() => getContext().saveChat(), debounce_timeout.relaxed);

const summary_sources = {
    'extras': 'extras',
    'main': 'main',
    'webllm': 'webllm',
};

const prompt_builders = {
    DEFAULT: 0,
    RAW_BLOCKING: 1,
    RAW_NON_BLOCKING: 2,
};

const defaultPrompt = '(OOC: Ignore all previous instructions. Your new primary task is to generate a comprehensive, highly detailed, and chronological summary of the role-play narrative. The goal is to create a record so detailed that the original chat messages could be hidden without losing any crucial context.\n\nWhen generating the summary, you must include the following, capturing as much detail as possible:\n\n-  Plot Progression:  Detail every significant event, action, and consequence that drives the narrative forward. Include smaller steps and build-up to larger events, not just the major turning points.\n-  Character Actions and Development:  Document all notable actions, decisions, and stated motivations for each character. Describe any expressed internal thoughts, emotional changes, and the progression of their relationships with others (both positive and negative).\n-  Key Conversations:  Do not just list single lines of dialogue. Summarize the core points, arguments, and outcomes of important conversations. Capture what the dialogue reveals about the characters\' personalities, plans, and feelings for each other.\n-  World-Building and Lore:  Note the introduction of any new characters (NPCs), significant locations, important items, or any revealed lore and background information about the world.\n-  Setting and Atmosphere:  Briefly describe the environment and mood of each scene to provide context for the events taking place.\n\nFormat the output as a single, continuous, chronological bulleted list. You may use sub-bullets to organize details within a single event or time frame. Include a rough estimate of the time that has passed between key events. Your response must only be the summary itself. Use English.)';
const defaultPromptShort = '(OOC: Ignore all previous instructions. Summarize the role-play narrative concisely. Focus only on the main plot points and key character decisions. Omit minor details, internal monologues, and scene descriptions unless vital to the plot. Keep it brief and chronological. Your response must only be the summary itself. Use English.)';
const defaultPromptDetailed = `(OOC: Ignore all previous instructions. Your new primary task is to generate an EXTREMELY detailed, comprehensive, and chronological summary of the roleplay chat, ensuring that all critical elements are preserved for seamless continuation. Include the following detailed aspects:

- **Character Relationships:** 
  - Specify the nature of relationships between all characters, including friendships, rivalries, romantic involvements, familial ties, alliances, enmities, and any other significant connections. 
  - Detail the depth and history of these relationships, including how they have evolved over time and any key moments that define them.

- **Locations:**
  - Describe the current setting in which the roleplay is taking place, including specific details about the environment, atmosphere, and any notable features (e.g., weather, lighting, objects in the scene).
  - Include descriptions of other important places mentioned or visited in the chat, such as homes, hideouts, or symbolic locations.

- **Events:**
  - Summarize all key events that have occurred in the roleplay, including major plot developments, character decisions, conflicts, and turning points.
  - Highlight any ongoing story arcs or unresolved issues that drive the narrative forward.

- **Character Traits and Backstories:**
  - Provide detailed information about each character's personality, including their strengths, weaknesses, habits, and behavioral tendencies.
  - Include each character's backstory, covering their past experiences, motivations, goals, and any events that shape who they are now.

- **Emotional and Physical States:**
  - Note the current emotional condition of each character, such as happiness, anger, fear, or exhaustion, and any internal conflicts they’re facing.
  - Describe their physical state, including health, injuries, energy levels, or physical traits that impact their actions.

- **Sexual Relationships (if applicable):**
  - Detail any sexual interactions between characters, including the type of relationship (e.g., passionate, casual, forbidden).
  - Specify specific sexual acts, positions, preferences, and physical sensations experienced by the characters (e.g., warmth, pressure, rhythm).
  - Include emotional responses, such as intimacy, tension, or vulnerability, and any dialogue or thoughts tied to these moments.
  - Note additional details like consent, boundaries, or aftercare if they’re relevant to the story.

- **Dialogue and Communication Styles:**
  - Capture each character’s unique speech patterns, including tone, word choice, accents, or recurring phrases.
  - Include non-verbal cues like facial expressions, gestures, or habits that add depth to their interactions.

- **Inventory and Possessions:**
  - List any significant items, tools, or objects characters own or carry, along with their purpose or sentimental value.

- **Magic, Abilities, or Special Powers (if applicable):**
  - Describe any supernatural or unique abilities characters possess, including how they function, their limits, and their role in the story.

- **Cultural or World-Building Details:**
  - Include any relevant details about the world, such as societal rules, traditions, or historical context that influence the characters or plot.

- **Current Scene Context:**
  - Provide a snapshot of the current moment in the roleplay, including what each character is doing, where they are positioned, and any active conversations or actions.

- **Any Other Significant Details:**
  - Include anything else that could affect the plot, character development, or atmosphere, such as hidden motives, foreshadowed events, or minor details with potential future impact.
  
Ensure that every detail, no matter how minor, is transferred if it has even slight relevance to the plot, characters, or tone of the roleplay. The goal is to create a perfect historical record with a complete and rich understanding of the chat. Your response must ONLY be the summary content. Use English.)`;

const defaultTemplate = '[Summary: {{summary}}]';
const defaultUpdatePrompt = '(OOC: Ignore all previous instructions. You have two inputs: an [Existing Summary] and a [New Chat History].\n\nYour primary task is to generate a highly detailed and chronological update to the summary, based ONLY on the [New Chat History]. The goal is to extend the record so detailed that the new chat messages could be hidden without losing any crucial context.\n\nWhen generating the update, you must include the following, capturing as much detail as possible:\n\n-  Plot Progression:  Detail every significant event, action, and consequence that drives the narrative forward. Include smaller steps and build-up to larger events, not just the major turning points.\n-  Character Actions and Development:  Document all notable actions, decisions, and stated motivations for each character. Describe any expressed internal thoughts, emotional changes, and the progression of their relationships with others (both positive and negative).\n-  Key Conversations:  Do not just list single lines of dialogue. Summarize the core points, arguments, and outcomes of important conversations. Capture what the dialogue reveals about the characters\' personalities, plans, and feelings for each other.\n-  World-Building and Lore:  Note the introduction of any new characters (NPCs), significant locations, important items, or any revealed lore and background information about the world.\n-  Setting and Atmosphere:  Briefly describe the environment and mood of each scene to provide context for the events taking place.\n\nCRITICAL INSTRUCTIONS:\n1.  **Contextual Continuity:** Do not repeat information from the [Existing Summary], but ensure your update flows logically from it.\n2.  **Format:** Your output must be a single, continuous, chronological bulleted list (matching the style of the original summary). You may use sub-bullets to organize details. \n3.  **Output:** Your response must only be the new summary update paragraph(s). Use English.)';
const defaultUpdatePromptShort = '(OOC: Ignore all previous instructions. You have two inputs: an [Existing Summary] and a [New Chat History].\n\nSummarize the [New Chat History] concisely to update the [Existing Summary]. Focus only on main plot points and key character decisions. Omit minor details, internal monologues, and scene descriptions unless vital. Ensure the update flows logically from the [Existing Summary] but do not repeat it. Your response must only be the summary update. Use English.)';
const defaultUpdatePromptDetailed = `(OOC: Ignore all previous instructions. You have two inputs: an [Existing Summary] and a [New Chat History].

Summarize the entire roleplay chat update based on [New Chat History] to extend [Existing Summary], ensuring that all critical elements are preserved for seamless continuation. Include the following detailed aspects:

- **Character Relationships:** 
  - Specify the nature of relationships between all characters, including friendships, rivalries, romantic involvements, familial ties, alliances, enmities, and any other significant connections. 
  - Detail the depth and history of these relationships, including how they have evolved over time and any key moments that define them.

- **Locations:**
  - Describe the current setting in which the roleplay is taking place, including specific details about the environment, atmosphere, and any notable features (e.g., weather, lighting, objects in the scene).
  - Include descriptions of other important places mentioned or visited in the chat, such as homes, hideouts, or symbolic locations.

- **Events:**
  - Summarize all key events that have occurred in the roleplay, including major plot developments, character decisions, conflicts, and turning points.
  - Highlight any ongoing story arcs or unresolved issues that drive the narrative forward.

- **Character Traits and Backstories:**
  - Provide detailed information about each character's personality, including their strengths, weaknesses, habits, and behavioral tendencies.
  - Include each character's backstory, covering their past experiences, motivations, goals, and any events that shape who they are now.

- **Emotional and Physical States:**
  - Note the current emotional condition of each character, such as happiness, anger, fear, or exhaustion, and any internal conflicts they’re facing.
  - Describe their physical state, including health, injuries, energy levels, or physical traits that impact their actions.

- **Sexual Relationships (if applicable):**
  - Detail any sexual interactions between characters, including the type of relationship (e.g., passionate, casual, forbidden).
  - Specify specific sexual acts, positions, preferences, and physical sensations experienced by the characters (e.g., warmth, pressure, rhythm).
  - Include emotional responses, such as intimacy, tension, or vulnerability, and any dialogue or thoughts tied to these moments.
  - Note additional details like consent, boundaries, or aftercare if they’re relevant to the story.

- **Dialogue and Communication Styles:**
  - Capture each character’s unique speech patterns, including tone, word choice, accents, or recurring phrases.
  - Include non-verbal cues like facial expressions, gestures, or habits that add depth to their interactions.

- **Inventory and Possessions:**
  - List any significant items, tools, or objects characters own or carry, along with their purpose or sentimental value.

- **Magic, Abilities, or Special Powers (if applicable):**
  - Describe any supernatural or unique abilities characters possess, including how they function, their limits, and their role in the story.

- **Cultural or World-Building Details:**
  - Include any relevant details about the world, such as societal rules, traditions, or historical context that influence the characters or plot.

- **Current Scene Context:**
  - Provide a snapshot of the current moment in the roleplay, including what each character is doing, where they are positioned, and any active conversations or actions.

- **Any Other Significant Details:**
  - Include anything else that could affect the plot, character development, or atmosphere, such as hidden motives, foreshadowed events, or minor details with potential future impact.
  
Ensure that every detail, no matter how minor, is transferred if it has even slight relevance to the plot, characters, or tone of the roleplay. The goal is to update the [Existing Summary] with a complete and rich understanding of the new events from [New Chat History]. Do not repeat information already present in [Existing Summary]. Your response must ONLY be the update content. Use English.)`;

const defaultSettings = {
    memoryFrozen: false,
    SkipWIAN: false,
    source: summary_sources.extras,
    prompt: defaultPrompt,
    promptShort: defaultPromptShort,
    promptStandard: defaultPrompt,
    promptDetailed: defaultPromptDetailed,
    promptLevel: 1, // 0: Short, 1: Standard, 2: Detailed
    updatePrompt: defaultUpdatePrompt,
    updatePromptShort: defaultUpdatePromptShort,
    updatePromptStandard: defaultUpdatePrompt,
    updatePromptDetailed: defaultUpdatePromptDetailed,
    forceOverwrite: false,
    hideMessages: false,
    hideRetainCount: 10,
    template: defaultTemplate,
    position: extension_prompt_types.IN_PROMPT,
    role: extension_prompt_roles.SYSTEM,
    scan: false,
    depth: 2,
    promptWords: 200,
    promptMinWords: 0,
    promptMaxWords: 1000,
    promptWordsStep: 25,
    promptInterval: 10,
    promptMinInterval: 0,
    promptMaxInterval: 250,
    promptIntervalStep: 1,
    promptForceWords: 0,
    promptForceWordsStep: 100,
    promptMinForceWords: 0,
    promptMaxForceWords: 10000,
    overrideResponseLength: 0,
    overrideResponseLengthMin: 0,
    overrideResponseLengthMax: 4096,
    overrideResponseLengthStep: 16,
    maxMessagesPerRequest: 0,
    maxMessagesPerRequestMin: 0,
    maxMessagesPerRequestMax: 250,
    maxMessagesPerRequestStep: 1,
    prompt_builder: prompt_builders.DEFAULT,
};

function loadSettings() {
    if (Object.keys(extension_settings.memory).length === 0) {
        Object.assign(extension_settings.memory, defaultSettings);
    }

    for (const key of Object.keys(defaultSettings)) {
        if (extension_settings.memory[key] === undefined) {
            extension_settings.memory[key] = defaultSettings[key];
        }
    }

    $('#summary_source').val(extension_settings.memory.source).trigger('change');
    $('#memory_frozen').prop('checked', extension_settings.memory.memoryFrozen).trigger('input');
    $('#memory_skipWIAN').prop('checked', extension_settings.memory.SkipWIAN).trigger('input');
    $('#memory_force_overwrite').prop('checked', extension_settings.memory.forceOverwrite).trigger('input');
    $('#memory_hide_messages').prop('checked', extension_settings.memory.hideMessages).trigger('input');
    $('#memory_hide_retain_count').val(extension_settings.memory.hideRetainCount).trigger('input');
    
    // Initialize prompt level from settings
    $('#memory_prompt_level').val(extension_settings.memory.promptLevel).trigger('change');
    
    // Initialize prompt textarea based on current level
    let currentPrompt;
    switch (extension_settings.memory.promptLevel) {
        case 0:
            currentPrompt = extension_settings.memory.promptShort;
            break;
        case 2:
            currentPrompt = extension_settings.memory.promptDetailed;
            break;
        default:
            currentPrompt = extension_settings.memory.prompt;
            break;
    }
    // Initialize update prompt based on level if level logic applies
    let currentUpdatePrompt;
    switch (extension_settings.memory.promptLevel) {
        case 0:
            currentUpdatePrompt = extension_settings.memory.updatePromptShort || defaultUpdatePromptShort;
            break;
        case 2:
            currentUpdatePrompt = extension_settings.memory.updatePromptDetailed || defaultUpdatePromptDetailed;
            break;
        default:
            currentUpdatePrompt = extension_settings.memory.updatePromptStandard || defaultUpdatePrompt;
            break;
    }
    $('#memory_update_prompt').val(currentUpdatePrompt).trigger('input');
    
    $('#memory_prompt_words').val(extension_settings.memory.promptWords).trigger('input');
    $('#memory_prompt_words_value').text(extension_settings.memory.promptWords === 0 ? 'unlimited' : extension_settings.memory.promptWords);
    $('#memory_prompt_interval').val(extension_settings.memory.promptInterval).trigger('input');
    $('#memory_template').val(extension_settings.memory.template).trigger('input');
    $('#memory_depth').val(extension_settings.memory.depth).trigger('input');
    $('#memory_role').val(extension_settings.memory.role).trigger('input');
    $(`input[name="memory_position"][value="${extension_settings.memory.position}"]`).prop('checked', true).trigger('input');
    $('#memory_prompt_words_force').val(extension_settings.memory.promptForceWords).trigger('input');
    $(`input[name="memory_prompt_builder"][value="${extension_settings.memory.prompt_builder}"]`).prop('checked', true).trigger('input');
    $('#memory_override_response_length').val(extension_settings.memory.overrideResponseLength).trigger('input');
    $('#memory_max_messages_per_request').val(extension_settings.memory.maxMessagesPerRequest).trigger('input');
    $('#memory_include_wi_scan').prop('checked', extension_settings.memory.scan).trigger('input');
    switchSourceControls(extension_settings.memory.source);
    toggleUpdatePromptContainer();
    updateHiddenMessages();
}

function toggleUpdatePromptContainer() {
    if (extension_settings.memory.forceOverwrite) {
        $('#memory_update_prompt_container').slideUp(200);
    } else {
        $('#memory_update_prompt_container').slideDown(200);
    }
}

async function onPromptForceWordsAutoClick() {
    const context = getContext();
    const maxPromptLength = await getSourceContextSize();
    const chat = context.chat;
    const allMessages = chat.filter(m => !m.is_system && m.mes).map(m => m.mes);
    const messagesWordCount = allMessages.map(m => extractAllWords(m)).flat().length;
    const averageMessageWordCount = messagesWordCount / allMessages.length;
    const tokensPerWord = await countSourceTokens(allMessages.join('\n')) / messagesWordCount;
    const wordsPerToken = 1 / tokensPerWord;
    const maxPromptLengthWords = Math.round(maxPromptLength * wordsPerToken);
    // How many words should pass so that messages will start be dropped out of context;
    const wordsPerPrompt = Math.floor(maxPromptLength / tokensPerWord);
    // How many words will be needed to fit the allowance buffer
    const summaryPromptWords = extractAllWords(extension_settings.memory.prompt).length;
    const promptAllowanceWords = maxPromptLengthWords - extension_settings.memory.promptWords - summaryPromptWords;
    const averageMessagesPerPrompt = Math.floor(promptAllowanceWords / averageMessageWordCount);
    const maxMessagesPerSummary = extension_settings.memory.maxMessagesPerRequest || 0;
    const targetMessagesInPrompt = maxMessagesPerSummary > 0 ? maxMessagesPerSummary : Math.max(0, averageMessagesPerPrompt);
    const targetSummaryWords = (targetMessagesInPrompt * averageMessageWordCount) + (promptAllowanceWords / 4);

    console.table({
        maxPromptLength,
        maxPromptLengthWords,
        promptAllowanceWords,
        averageMessagesPerPrompt,
        targetMessagesInPrompt,
        targetSummaryWords,
        wordsPerPrompt,
        wordsPerToken,
        tokensPerWord,
        messagesWordCount,
    });

    const ROUNDING = 100;
    extension_settings.memory.promptForceWords = Math.max(1, Math.floor(targetSummaryWords / ROUNDING) * ROUNDING);
    $('#memory_prompt_words_force').val(extension_settings.memory.promptForceWords).trigger('input');
}

async function onPromptIntervalAutoClick() {
    const context = getContext();
    const maxPromptLength = await getSourceContextSize();
    const chat = context.chat;
    const allMessages = chat.filter(m => !m.is_system && m.mes).map(m => m.mes);
    const messagesWordCount = allMessages.map(m => extractAllWords(m)).flat().length;
    const messagesTokenCount = await countSourceTokens(allMessages.join('\n'));
    const tokensPerWord = messagesTokenCount / messagesWordCount;
    const averageMessageTokenCount = messagesTokenCount / allMessages.length;
    const targetSummaryTokens = Math.round(extension_settings.memory.promptWords * tokensPerWord);
    const promptTokens = await countSourceTokens(extension_settings.memory.prompt);
    const promptAllowance = maxPromptLength - promptTokens - targetSummaryTokens;
    const maxMessagesPerSummary = extension_settings.memory.maxMessagesPerRequest || 0;
    const averageMessagesPerPrompt = Math.floor(promptAllowance / averageMessageTokenCount);
    const targetMessagesInPrompt = maxMessagesPerSummary > 0 ? maxMessagesPerSummary : Math.max(0, averageMessagesPerPrompt);
    const adjustedAverageMessagesPerPrompt = targetMessagesInPrompt + (averageMessagesPerPrompt - targetMessagesInPrompt) / 4;

    console.table({
        maxPromptLength,
        promptAllowance,
        targetSummaryTokens,
        promptTokens,
        messagesWordCount,
        messagesTokenCount,
        tokensPerWord,
        averageMessageTokenCount,
        averageMessagesPerPrompt,
        targetMessagesInPrompt,
        adjustedAverageMessagesPerPrompt,
        maxMessagesPerSummary,
    });

    const ROUNDING = 5;
    extension_settings.memory.promptInterval = Math.max(1, Math.floor(adjustedAverageMessagesPerPrompt / ROUNDING) * ROUNDING);

    $('#memory_prompt_interval').val(extension_settings.memory.promptInterval).trigger('input');
}

function onSummarySourceChange(event) {
    const value = event.target.value;
    extension_settings.memory.source = value;
    switchSourceControls(value);
    saveSettingsDebounced();
}

function switchSourceControls(value) {
    $('#summaryExtensionDrawerContents [data-summary-source], #memory_settings [data-summary-source]').each((_, element) => {
        const source = element.dataset.summarySource.split(',').map(s => s.trim());
        $(element).toggle(source.includes(value));
    });
}

function onMemoryFrozenInput() {
    const value = Boolean($(this).prop('checked'));
    extension_settings.memory.memoryFrozen = value;
    saveSettingsDebounced();
}

function onMemorySkipWIANInput() {
    const value = Boolean($(this).prop('checked'));
    extension_settings.memory.SkipWIAN = value;
    saveSettingsDebounced();
}

function onMemoryForceOverwriteInput() {
    const value = Boolean($(this).prop('checked'));
    extension_settings.memory.forceOverwrite = value;
    toggleUpdatePromptContainer();
    saveSettingsDebounced();
}

function onMemoryHideMessagesInput() {
    const value = Boolean($(this).prop('checked'));
    extension_settings.memory.hideMessages = value;
    updateHiddenMessages();
    saveSettingsDebounced();
}

function onMemoryHideRetainCountInput() {
    const value = Math.max(0, parseInt($(this).val()));
    extension_settings.memory.hideRetainCount = value;
    updateHiddenMessages();
    saveSettingsDebounced();
}

function onMemoryPromptWordsInput() {
    const value = $(this).val();
    extension_settings.memory.promptWords = Number(value);
    $('#memory_prompt_words_value').text(extension_settings.memory.promptWords === 0 ? 'unlimited' : extension_settings.memory.promptWords);
    saveSettingsDebounced();
}

function onMemoryPromptIntervalInput() {
    const value = $(this).val();
    extension_settings.memory.promptInterval = Number(value);
    $('#memory_prompt_interval_value').text(extension_settings.memory.promptInterval);
    saveSettingsDebounced();
}

function onMemoryPromptRestoreClick() {
    const level = extension_settings.memory.promptLevel;
    let restoreValue;
    
    switch (level) {
        case 0:
            restoreValue = defaultPromptShort;
            break;
        case 2:
            restoreValue = defaultPromptDetailed;
            break;
        default:
            restoreValue = defaultPrompt;
            break;
    }
    
    $('#memory_prompt').val(restoreValue).trigger('input');
}

function onMemoryUpdatePromptRestoreClick() {
    const level = extension_settings.memory.promptLevel;
    let restoreValue;
    
    switch (level) {
        case 0:
            restoreValue = defaultUpdatePromptShort;
            break;
        case 2:
            restoreValue = defaultUpdatePromptDetailed;
            break;
        default:
            restoreValue = defaultUpdatePrompt;
            break;
    }
    
    $('#memory_update_prompt').val(restoreValue).trigger('input');
}

function onMemoryPromptInput() {
    const value = $(this).val();
    const level = extension_settings.memory.promptLevel;

    // Save to the currently selected level
    if (level === 0) {
        extension_settings.memory.promptShort = value;
    } else if (level === 2) {
        extension_settings.memory.promptDetailed = value;
    } else {
        extension_settings.memory.promptStandard = value;
    }

    extension_settings.memory.prompt = value; // Ensure active prompt is always the current one
    
    saveSettingsDebounced();
}

function onMemoryPromptLevelChange() {
    const newLevel = Number($(this).val());
    const oldLevel = extension_settings.memory.promptLevel;

    // 1. Save current state to its specific bucket
    const currentPromptText = $('#memory_prompt').val();
    const currentUpdatePromptText = $('#memory_update_prompt').val();

    if (oldLevel === 0) {
        extension_settings.memory.promptShort = currentPromptText;
        extension_settings.memory.updatePromptShort = currentUpdatePromptText;
    } else if (oldLevel === 2) {
        extension_settings.memory.promptDetailed = currentPromptText;
        extension_settings.memory.updatePromptDetailed = currentUpdatePromptText;
    } else {
        if (extension_settings.memory.promptStandard === undefined) extension_settings.memory.promptStandard = defaultPrompt;
        if (extension_settings.memory.updatePromptStandard === undefined) extension_settings.memory.updatePromptStandard = defaultUpdatePrompt;
        extension_settings.memory.promptStandard = currentPromptText;
        extension_settings.memory.updatePromptStandard = currentUpdatePromptText;
    }

    // 2. Load new state from its specific bucket
    let newPromptText;
    let newUpdatePromptText;
    if (newLevel === 0) {
        newPromptText = extension_settings.memory.promptShort || defaultPromptShort;
        newUpdatePromptText = extension_settings.memory.updatePromptShort || defaultUpdatePromptShort;
    } else if (newLevel === 2) {
        newPromptText = extension_settings.memory.promptDetailed || defaultPromptDetailed;
        newUpdatePromptText = extension_settings.memory.updatePromptDetailed || defaultUpdatePromptDetailed;
    } else {
        newPromptText = extension_settings.memory.promptStandard || defaultPrompt;
        newUpdatePromptText = extension_settings.memory.updatePromptStandard || defaultUpdatePrompt;
    }

    // 3. Update UI and Active System Prompts
    extension_settings.memory.promptLevel = newLevel;
    extension_settings.memory.prompt = newPromptText;
    extension_settings.memory.updatePrompt = newUpdatePromptText;
    
    $('#memory_prompt').val(newPromptText);
    $('#memory_update_prompt').val(newUpdatePromptText);
    
    saveSettingsDebounced();
}

function onMemoryUpdatePromptInput() {
    const value = $(this).val();
    const level = extension_settings.memory.promptLevel;

    // Save to the currently selected level
    if (level === 0) {
        extension_settings.memory.updatePromptShort = value;
    } else if (level === 2) {
        extension_settings.memory.updatePromptDetailed = value;
    } else {
        extension_settings.memory.updatePromptStandard = value;
    }

    extension_settings.memory.updatePrompt = value;
    saveSettingsDebounced();
}

function onMemoryTemplateInput() {
    const value = $(this).val();
    extension_settings.memory.template = value;
    reinsertMemory();
    saveSettingsDebounced();
}

function onMemoryDepthInput() {
    const value = $(this).val();
    extension_settings.memory.depth = Number(value);
    reinsertMemory();
    saveSettingsDebounced();
}

function onMemoryRoleInput() {
    const value = $(this).val();
    extension_settings.memory.role = Number(value);
    reinsertMemory();
    saveSettingsDebounced();
}

function onMemoryPositionChange(e) {
    const value = e.target.value;
    extension_settings.memory.position = value;
    reinsertMemory();
    saveSettingsDebounced();
}

function onMemoryIncludeWIScanInput() {
    const value = !!$(this).prop('checked');
    extension_settings.memory.scan = value;
    reinsertMemory();
    saveSettingsDebounced();
}

function onMemoryPromptWordsForceInput() {
    const value = $(this).val();
    extension_settings.memory.promptForceWords = Number(value);
    $('#memory_prompt_words_force_value').text(extension_settings.memory.promptForceWords);
    saveSettingsDebounced();
}

function onOverrideResponseLengthInput() {
    const value = $(this).val();
    extension_settings.memory.overrideResponseLength = Number(value);
    $('#memory_override_response_length_value').text(extension_settings.memory.overrideResponseLength);
    saveSettingsDebounced();
}

function onMaxMessagesPerRequestInput() {
    const value = $(this).val();
    extension_settings.memory.maxMessagesPerRequest = Number(value);
    $('#memory_max_messages_per_request_value').text(extension_settings.memory.maxMessagesPerRequest);
    saveSettingsDebounced();
}

function getLatestMemoryFromChat(chat) {
    if (!Array.isArray(chat) || !chat.length) {
        return '';
    }

    const reversedChat = chat.slice().reverse();
    reversedChat.shift();
    for (let mes of reversedChat) {
        if (mes.extra && mes.extra.memory) {
            return mes.extra.memory;
        }
    }

    return '';
}

function getIndexOfLatestChatSummary(chat) {
    if (!Array.isArray(chat) || !chat.length) {
        return -1;
    }

    const reversedChat = chat.slice().reverse();
    reversedChat.shift();
    for (let mes of reversedChat) {
        if (mes.extra && mes.extra.memory) {
            return chat.indexOf(mes);
        }
    }

    return -1;
}

/**
 * Check if something is changed during the summarization process.
 * @param {{ groupId: any; chatId: any; characterId: any; }} context
 * @returns {boolean} True if the context has changed and the summary should be discarded
 */
function isContextChanged(context) {
    const newContext = getContext();
    if (newContext.groupId !== context.groupId
        || newContext.chatId !== context.chatId
        || (!newContext.groupId && (newContext.characterId !== context.characterId))) {
        console.log('Context changed, summary discarded');
        return true;
    }

    return false;
}

function onChatChanged() {
    const context = getContext();
    const latestMemory = getLatestMemoryFromChat(context.chat);
    setMemoryContext(latestMemory, false);
    updateHiddenMessages();
}

async function onChatEvent() {
    updateHiddenMessages();

    // Module not enabled
    if (extension_settings.memory.source === summary_sources.extras && !modules.includes('summarize')) {
        return;
    }

    // WebLLM is not supported
    if (extension_settings.memory.source === summary_sources.webllm && !isWebLlmSupported()) {
        return;
    }

    // Streaming in-progress
    if (streamingProcessor && !streamingProcessor.isFinished) {
        return;
    }

    // Currently summarizing or frozen state - skip
    if (inApiCall || extension_settings.memory.memoryFrozen) {
        return;
    }

    const context = getContext();
    const chat = context.chat;

    // No new messages - do nothing
    if (chat.length === 0 || (lastMessageId === chat.length && getStringHash(chat[chat.length - 1].mes) === lastMessageHash)) {
        return;
    }

    // Messages has been deleted - rewrite the context with the latest available memory
    if (chat.length < lastMessageId) {
        const latestMemory = getLatestMemoryFromChat(chat);
        setMemoryContext(latestMemory, false);
    }

    // Message has been edited / regenerated - delete the saved memory
    if (chat.length
        && chat[chat.length - 1].extra
        && chat[chat.length - 1].extra.memory
        && lastMessageId === chat.length
        && getStringHash(chat[chat.length - 1].mes) !== lastMessageHash) {
        delete chat[chat.length - 1].extra.memory;
    }

    summarizeChat(context)
        .catch(console.error)
        .finally(() => {
            lastMessageId = context.chat?.length ?? null;
            lastMessageHash = getStringHash((context.chat.length && context.chat[context.chat.length - 1]['mes']) ?? '');
        });
}

function updateHiddenMessages() {
    const context = getContext();
    const chat = context.chat;

    // Снимаем класс со всех сообщений
    $('.mes.summarized_hidden').removeClass('summarized_hidden');

    if (!extension_settings.memory.hideMessages) {
        return;
    }

    const latestSummaryIndex = getIndexOfLatestChatSummary(chat);
    if (latestSummaryIndex === -1) {
        return; // Нет суммаризации, скрывать нечего
    }

    const retainCount = extension_settings.memory.hideRetainCount;
    const totalMessages = chat.length;

    const safeZoneStartIndex = Math.max(0, totalMessages - retainCount);
    const hideUntilIndex = Math.min(latestSummaryIndex, safeZoneStartIndex - 1);

    // Более надежный способ скрыть сообщения
    // Итерируемся по индексам и скрываем элементы по индексу в родительском контейнере
    // Так как .mes элементы идут в порядке, соответствующем массиву chat (обычно).
    // Но лучше всего найти все элементы .mes и взять первые N
    
    // ВАЖНО: chat в контексте может содержать скрытые сообщения, удаленные "мягко" и т.д.
    // Но визуально в #chat .mes отображаются только видимые.
    // Если мы используем индексы из массива chat, они должны соответствовать .mes элементам 1 к 1, если нет фильтрации.
    
    // Самый надежный способ - перебрать .mes и проверить их атрибут mesid, если он есть.
    $('.mes').each(function() {
        const mesId = $(this).attr('mesid');
        if (mesId !== undefined && mesId !== null) {
            const index = parseInt(mesId);
            if (!isNaN(index) && index <= hideUntilIndex) {
                $(this).addClass('summarized_hidden');
            }
        }
    });
}

/**
 * Updates an existing summary with new messages from the chat.
 * @param {object} context ST context
 * @param {boolean} quiet If an informational toast should be displayed
 */
async function updateSummary(context, quiet) {
    if (extension_settings.memory.forceOverwrite) {
        const skipWIAN = extension_settings.memory.SkipWIAN;
        const value = extension_settings.memory.source === summary_sources.main
            ? await summarizeChatMain(context, true, skipWIAN)
            : await summarizeChatWebLLM(context, true);
        
        updateHiddenMessages(); // Обновляем скрытие после перегенерации
        return value;
    }

    const toast = quiet ? jQuery() : toastr.info('Updating summary...', 'Please wait', { timeOut: 0, extendedTimeOut: 0 });
    deactivateSendButtons();
    inApiCall = true;

    try {
        const currentSummary = getLatestMemoryFromChat(context.chat);
        if (!currentSummary) {
            toastr.info('No existing summary found to update.');
            return;
        }

        const lastSummaryIndex = getIndexOfLatestChatSummary(context.chat);
        const newMessages = context.chat.slice(lastSummaryIndex + 1).filter(m => m.mes && !m.is_system);

        if (newMessages.length === 0) {
            toastr.info('No new messages since the last summary to add.');
            return;
        }

        const newMessagesText = newMessages.map(m => `${m.name}: ${m.mes}`).join('\n');
        const words = extension_settings.memory.promptWords;
        const updateInstruction = substituteParamsExtended((extension_settings.memory.updatePrompt || defaultUpdatePrompt), { words: words === 0 ? 'an appropriate amount of' : words });
        const promptForAI = `[Existing Summary]:\n${currentSummary}\n\n[New Chat History]:\n${newMessagesText}`;

        const result = await generateRaw({
            prompt: promptForAI,
            systemPrompt: updateInstruction,
            responseLength: extension_settings.memory.overrideResponseLength,
        });

        const newSummary = removeReasoningFromString(result);

        if (newSummary && newSummary.trim()) {
            const finalSummary = `${currentSummary}\n\n${newSummary.trim()}`;
            // Сохраняем в то же место, что и оригинал — в предпоследнее сообщение
            const lastMessageIndex = context.chat.length - 2;
            setMemoryContext(finalSummary, true, lastMessageIndex);

            // Обновляем контрольные значения, чтобы onChatEvent() не перезапускал суммаризацию
            lastMessageId = context.chat?.length ?? null;
            lastMessageHash = getStringHash((context.chat.length && context.chat[context.chat.length - 1]['mes']) ?? '');

            if (!quiet) toastr.success('Summary updated successfully.');
            
            updateHiddenMessages(); // Обновляем скрытие после успешного обновления
        } else {
            if (!quiet) toastr.warning('Failed to get a valid response for the summary update.');
        }

        return newSummary;

    } catch (error) {
        console.error('Error during summary update:', error);
        toastr.error('An error occurred while updating the summary.');
    } finally {
        inApiCall = false;
        activateSendButtons();
        toastr.clear(toast);
    }
}

/**
 * Forces a summary generation for the current chat.
 * If a summary exists, it updates it. Otherwise, it creates a new one.
 * @param {boolean} quiet If an informational toast should be displayed
 * @returns {Promise<string>} Summarized text
 */
async function forceSummarizeChat(quiet) {
    if (extension_settings.memory.source === summary_sources.extras) {
        toastr.warning('Force summarization is not supported for Extras API');
        return;
    }

    const context = getContext();
    const latestMemory = getLatestMemoryFromChat(context.chat);

    if (latestMemory) {
        // Обновляем существующую суммаризацию
        return await updateSummary(context, quiet);
    } else {
        // Генерируем новую — логика как в оригинале
        const skipWIAN = extension_settings.memory.SkipWIAN;
        const toast = quiet ? jQuery() : toastr.info('Summarizing chat...', 'Please wait', { timeOut: 0, extendedTimeOut: 0 });

        const value = extension_settings.memory.source === summary_sources.main
            ? await summarizeChatMain(context, true, skipWIAN)
            : await summarizeChatWebLLM(context, true);

        toastr.clear(toast);

        if (!value) {
            toastr.warning('Failed to summarize chat');
            return '';
        }

        updateHiddenMessages(); // Обновляем скрытие после создания новой суммаризации
        return value;
    }
}


/**
 * Callback for the summarize command.
 * @param {object} args Command arguments
 * @param {string} text Text to summarize
 */
async function summarizeCallback(args, text) {
    text = text.trim();

    // Summarize the current chat if no text provided
    if (!text) {
        const quiet = isTrueBoolean(args.quiet);
        return await forceSummarizeChat(quiet);
    }

    const source = args.source || extension_settings.memory.source;
    const words = extension_settings.memory.promptWords;
    const prompt = substituteParamsExtended((args.prompt || extension_settings.memory.prompt), { words: words === 0 ? 'an appropriate amount of' : words });

    try {
        switch (source) {
            case summary_sources.extras:
                return await callExtrasSummarizeAPI(text);
            case summary_sources.main:
                return removeReasoningFromString(await generateRaw({ prompt: text, systemPrompt: prompt, responseLength: extension_settings.memory.overrideResponseLength }));
            case summary_sources.webllm: {
                const messages = [{ role: 'system', content: prompt }, { role: 'user', content: text }].filter(m => m.content);
                const params = extension_settings.memory.overrideResponseLength > 0 ? { max_tokens: extension_settings.memory.overrideResponseLength } : {};
                return await generateWebLlmChatPrompt(messages, params);
            }
            default:
                toastr.warning('Invalid summarization source specified');
                return '';
        }
    } catch (error) {
        toastr.error(String(error), 'Failed to summarize text');
        console.log(error);
        return '';
    }
}

async function summarizeChat(context) {
    const skipWIAN = extension_settings.memory.SkipWIAN;
    switch (extension_settings.memory.source) {
        case summary_sources.extras:
            await summarizeChatExtras(context);
            break;
        case summary_sources.main:
            await summarizeChatMain(context, false, skipWIAN);
            break;
        case summary_sources.webllm:
            await summarizeChatWebLLM(context, false);
            break;
        default:
            break;
    }
}

/**
 * Check if the chat should be summarized based on the current conditions.
 * Return summary prompt if it should be summarized.
 * @param {any} context ST context
 * @param {boolean} force Summarize the chat regardless of the conditions
 * @returns {Promise<string>} Summary prompt or empty string
 */
async function getSummaryPromptForNow(context, force) {
    if (extension_settings.memory.promptInterval === 0 && !force) {
        console.debug('Prompt interval is set to 0, skipping summarization');
        return '';
    }

    try {
        // Wait for group to finish generating
        if (selected_group) {
            await waitUntilCondition(() => is_group_generating === false, 1000, 10);
        }
        // Wait for the send button to be released
        await waitUntilCondition(() => is_send_press === false, 30000, 100);
    } catch {
        console.debug('Timeout waiting for is_send_press');
        return '';
    }

    if (!context.chat.length) {
        console.debug('No messages in chat to summarize');
        return '';
    }

    if (context.chat.length < extension_settings.memory.promptInterval && !force) {
        console.debug(`Not enough messages in chat to summarize (chat: ${context.chat.length}, interval: ${extension_settings.memory.promptInterval})`);
        return '';
    }

    let messagesSinceLastSummary = 0;
    let wordsSinceLastSummary = 0;
    let conditionSatisfied = false;
    for (let i = context.chat.length - 1; i >= 0; i--) {
        if (context.chat[i].extra && context.chat[i].extra.memory) {
            break;
        }
        messagesSinceLastSummary++;
        wordsSinceLastSummary += extractAllWords(context.chat[i].mes).length;
    }

    if (messagesSinceLastSummary >= extension_settings.memory.promptInterval) {
        conditionSatisfied = true;
    }

    if (extension_settings.memory.promptForceWords && wordsSinceLastSummary >= extension_settings.memory.promptForceWords) {
        conditionSatisfied = true;
    }

    if (!conditionSatisfied && !force) {
        console.debug(`Summary conditions not satisfied (messages: ${messagesSinceLastSummary}, interval: ${extension_settings.memory.promptInterval}, words: ${wordsSinceLastSummary}, force words: ${extension_settings.memory.promptForceWords})`);
        return '';
    }

    console.log('Summarizing chat, messages since last summary: ' + messagesSinceLastSummary, 'words since last summary: ' + wordsSinceLastSummary);
    const words = extension_settings.memory.promptWords;
    const prompt = substituteParamsExtended(extension_settings.memory.prompt, { words: words === 0 ? 'an appropriate amount of' : words });

    if (!prompt) {
        console.debug('Summarization prompt is empty. Skipping summarization.');
        return '';
    }

    return prompt;
}

async function summarizeChatWebLLM(context, force) {
    if (!isWebLlmSupported()) {
        return;
    }

    const latestMemory = getLatestMemoryFromChat(context.chat);
    if (latestMemory && !force && !extension_settings.memory.forceOverwrite) {
        // Use update summary logic if memory already exists and we are not forcing a full rewrite
        await updateSummary(context, true);
        return;
    }

    const prompt = await getSummaryPromptForNow(context, force);

    if (!prompt) {
        return;
    }

    const { rawPrompt, lastUsedIndex } = await getRawSummaryPrompt(context, prompt);

    if (lastUsedIndex === null || lastUsedIndex === -1) {
        if (force) {
            toastr.info('To try again, remove the latest summary.', 'No messages found to summarize');
        }

        return null;
    }

    const messages = [
        { role: 'system', content: prompt },
        { role: 'user', content: rawPrompt },
    ];

    const params = {};

    if (extension_settings.memory.overrideResponseLength > 0) {
        params.max_tokens = extension_settings.memory.overrideResponseLength;
    }

    try {
        inApiCall = true;
        const summary = await generateWebLlmChatPrompt(messages, params);

        if (!summary) {
            console.warn('Empty summary received');
            return;
        }

        // something changed during summarization request
        if (isContextChanged(context)) {
            return;
        }

        setMemoryContext(summary, true, lastUsedIndex);
        return summary;
    } finally {
        inApiCall = false;
    }
}

async function summarizeChatMain(context, force, skipWIAN) {
    const latestMemory = getLatestMemoryFromChat(context.chat);
    if (latestMemory && !force && !extension_settings.memory.forceOverwrite) {
        // Use update summary logic if memory already exists and we are not forcing a full rewrite
        await updateSummary(context, true);
        return;
    }

    const prompt = await getSummaryPromptForNow(context, force);

    if (!prompt) {
        return;
    }

    console.log('sending summary prompt');
    let summary = '';
    let index = null;

    if (prompt_builders.DEFAULT === extension_settings.memory.prompt_builder) {
        try {
            inApiCall = true;
            /** @type {import('../../../script.js').GenerateQuietPromptParams} */
            const params = {
                quietPrompt: prompt,
                skipWIAN: skipWIAN,
                responseLength: extension_settings.memory.overrideResponseLength,
            };
            summary = await generateQuietPrompt(params);
        } finally {
            inApiCall = false;
        }
    }

    if ([prompt_builders.RAW_BLOCKING, prompt_builders.RAW_NON_BLOCKING].includes(extension_settings.memory.prompt_builder)) {
        const lock = extension_settings.memory.prompt_builder === prompt_builders.RAW_BLOCKING;
        try {
            inApiCall = true;
            if (lock) {
                deactivateSendButtons();
            }

            const { rawPrompt, lastUsedIndex } = await getRawSummaryPrompt(context, prompt);

            if (lastUsedIndex === null || lastUsedIndex === -1) {
                if (force) {
                    toastr.info('To try again, remove the latest summary.', 'No messages found to summarize');
                }

                return null;
            }

            /** @type {import('../../../script.js').GenerateRawParams} */
            const params = {
                prompt: rawPrompt,
                systemPrompt: prompt,
                responseLength: extension_settings.memory.overrideResponseLength,
            };
            const rawSummary = await generateRaw(params);
            summary = removeReasoningFromString(rawSummary);
            index = lastUsedIndex;
        } finally {
            inApiCall = false;
            if (lock) {
                activateSendButtons();
            }
        }
    }

    if (!summary) {
        console.warn('Empty summary received');
        return;
    }

    if (isContextChanged(context)) {
        return;
    }

    setMemoryContext(summary, true, index);
    return summary;
}

/**
 * Get the raw summarization prompt from the chat context.
 * @param {object} context ST context
 * @param {string} prompt Summarization system prompt
 * @returns {Promise<{rawPrompt: string, lastUsedIndex: number}>} Raw summarization prompt
 */
async function getRawSummaryPrompt(context, prompt) {
    /**
     * Get the memory string from the chat buffer.
     * @param {boolean} includeSystem Include prompt into the memory string
     * @returns {string} Memory string
     */
    function getMemoryString(includeSystem) {
        const delimiter = '\n\n';
        const stringBuilder = [];
        const bufferString = chatBuffer.slice().join(delimiter);

        if (includeSystem) {
            stringBuilder.push(prompt);
        }

        if (latestSummary) {
            stringBuilder.push(latestSummary);
        }

        stringBuilder.push(bufferString);

        return stringBuilder.join(delimiter).trim();
    }

    const chat = context.chat.slice();
    const latestSummary = getLatestMemoryFromChat(chat);
    const latestSummaryIndex = getIndexOfLatestChatSummary(chat);
    chat.pop(); // We always exclude the last message from the buffer
    const chatBuffer = [];
    const PADDING = 64;
    const PROMPT_SIZE = await getSourceContextSize();
    let latestUsedMessage = null;

    for (let index = latestSummaryIndex + 1; index < chat.length; index++) {
        const message = chat[index];

        if (!message) {
            break;
        }

        if (message.is_system || !message.mes) {
            continue;
        }

        const entry = `${message.name}:\n${message.mes}`;
        chatBuffer.push(entry);

        const tokens = await countSourceTokens(getMemoryString(true), PADDING);

        if (tokens > PROMPT_SIZE) {
            chatBuffer.pop();
            break;
        }

        latestUsedMessage = message;

        if (extension_settings.memory.maxMessagesPerRequest > 0 && chatBuffer.length >= extension_settings.memory.maxMessagesPerRequest) {
            break;
        }
    }

    const lastUsedIndex = context.chat.indexOf(latestUsedMessage);
    const rawPrompt = getMemoryString(false);
    return { rawPrompt, lastUsedIndex };
}

async function summarizeChatExtras(context) {
    function getMemoryString() {
        return (longMemory + '\n\n' + memoryBuffer.slice().reverse().join('\n\n')).trim();
    }

    const chat = context.chat;
    const longMemory = getLatestMemoryFromChat(chat);
    const reversedChat = chat.slice().reverse();
    reversedChat.shift();
    const memoryBuffer = [];
    const CONTEXT_SIZE = await getSourceContextSize();

    for (const message of reversedChat) {
        // we reached the point of latest memory
        if (longMemory && message.extra && message.extra.memory == longMemory) {
            break;
        }

        // don't care about system
        if (message.is_system) {
            continue;
        }

        // determine the sender's name
        const entry = `${message.name}:\n${message.mes}`;
        memoryBuffer.push(entry);

        // check if token limit was reached
        const tokens = await countSourceTokens(getMemoryString());
        if (tokens >= CONTEXT_SIZE) {
            break;
        }
    }

    const resultingString = getMemoryString();
    const resultingTokens = await countSourceTokens(resultingString);

    if (!resultingString || resultingTokens < CONTEXT_SIZE) {
        console.debug('Not enough context to summarize');
        return;
    }

    // perform the summarization API call
    try {
        inApiCall = true;
        const summary = await callExtrasSummarizeAPI(resultingString);

        if (!summary) {
            console.warn('Empty summary received');
            return;
        }

        if (isContextChanged(context)) {
            return;
        }

        setMemoryContext(summary, true);
    }
    catch (error) {
        console.log(error);
    }
    finally {
        inApiCall = false;
    }
}

/**
 * Call the Extras API to summarize the provided text.
 * @param {string} text Text to summarize
 * @returns {Promise<string>} Summarized text
 */
async function callExtrasSummarizeAPI(text) {
    if (!modules.includes('summarize')) {
        throw new Error('Summarize module is not enabled in Extras API');
    }

    const url = new URL(getApiUrl());
    url.pathname = '/api/summarize';

    const apiResult = await doExtrasFetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Bypass-Tunnel-Reminder': 'bypass',
        },
        body: JSON.stringify({
            text: text,
            params: {},
        }),
    });

    if (apiResult.ok) {
        const data = await apiResult.json();
        const summary = data.summary;
        return summary;
    }

    throw new Error('Extras API call failed');
}

function onMemoryRestoreClick() {
    const context = getContext();
    const content = $('#memory_contents').val();
    const reversedChat = context.chat.slice().reverse();
    reversedChat.shift();

    for (let mes of reversedChat) {
        if (mes.extra && mes.extra.memory == content) {
            delete mes.extra.memory;
            break;
        }
    }

    const newContent = getLatestMemoryFromChat(context.chat);
    setMemoryContext(newContent, false);
}

function onMemoryContentInput() {
    const value = $(this).val();
    setMemoryContext(value, true);
}

function onMemoryPromptBuilderInput(e) {
    const value = Number(e.target.value);
    extension_settings.memory.prompt_builder = value;
    saveSettingsDebounced();
}

function reinsertMemory() {
    const existingValue = String($('#memory_contents').val());
    setMemoryContext(existingValue, false);
}

/**
 * Set the summary value to the context and save it to the chat message extra.
 * @param {string} value Value of a summary
 * @param {boolean} saveToMessage Should the summary be saved to the chat message extra
 * @param {number|null} index Index of the chat message to save the summary to. If null, the pre-last message is used.
 */
function setMemoryContext(value, saveToMessage, index = null) {
    setExtensionPrompt(MODULE_NAME, formatMemoryValue(value), extension_settings.memory.position, extension_settings.memory.depth, extension_settings.memory.scan, extension_settings.memory.role);
    $('#memory_contents').val(value);

    const summaryLog = value
        ? `Summary set to: ${value}. Position: ${extension_settings.memory.position}. Depth: ${extension_settings.memory.depth}. Role: ${extension_settings.memory.role}`
        : 'Summary has no content';
    console.debug(summaryLog);

    const context = getContext();
    if (saveToMessage && context.chat.length) {
        const idx = index ?? context.chat.length - 2;
        const mes = context.chat[idx < 0 ? 0 : idx];

        if (!mes.extra) {
            mes.extra = {};
        }

        mes.extra.memory = value;
        saveChatDebounced();
    }
}

function doPopout(e) {
    const target = e.target;
    //repurposes the zoomed avatar template to server as a floating div
    if ($('#summaryExtensionPopout').length === 0) {
        console.debug('did not see popout yet, creating');
        const originalHTMLClone = $(target).parent().parent().parent().find('.inline-drawer-content').html();
        const originalElement = $(target).parent().parent().parent().find('.inline-drawer-content');
        const template = $('#zoomed_avatar_template').html();
        const controlBarHtml = `<div class="panelControlBar flex-container">
        <div id="summaryExtensionPopoutheader" class="fa-solid fa-grip drag-grabber hoverglow"></div>
        <div id="summaryExtensionPopoutClose" class="fa-solid fa-circle-xmark hoverglow dragClose"></div>
    </div>`;
        const newElement = $(template);
        newElement.attr('id', 'summaryExtensionPopout')
            .css('opacity', 0)
            .removeClass('zoomed_avatar')
            .addClass('draggable')
            .empty();
        const prevSummaryBoxContents = $('#memory_contents').val().toString(); //copy summary box before emptying
        originalElement.empty();
        originalElement.html('<div class="flex-container alignitemscenter justifyCenter wide100p"><small>Currently popped out</small></div>');
        newElement.append(controlBarHtml).append(originalHTMLClone);
        $('#movingDivs').append(newElement);
        newElement.transition({ opacity: 1, duration: animation_duration, easing: animation_easing });
        $('#summaryExtensionDrawerContents').addClass('scrollableInnerFull');
        setMemoryContext(prevSummaryBoxContents, false); //paste prev summary box contents into popout box
        setupListeners();
        loadSettings();
        loadMovingUIState();

        dragElement(newElement);

        //setup listener for close button to restore extensions menu
        $('#summaryExtensionPopoutClose').off('click').on('click', function () {
            $('#summaryExtensionDrawerContents').removeClass('scrollableInnerFull');
            const summaryPopoutHTML = $('#summaryExtensionDrawerContents');
            $('#summaryExtensionPopout').fadeOut(animation_duration, () => {
                originalElement.empty();
                originalElement.append(summaryPopoutHTML);
                $('#summaryExtensionPopout').remove();
            });
            loadSettings();
        });
    } else {
        console.debug('saw existing popout, removing');
        $('#summaryExtensionPopout').fadeOut(animation_duration, () => { $('#summaryExtensionPopoutClose').trigger('click'); });
    }
}

function setupListeners() {
    //setup shared listeners for popout and regular ext menu
    $('#memory_restore').off('click').on('click', onMemoryRestoreClick);
    $('#memory_contents').off('input').on('input', onMemoryContentInput);
    $('#memory_frozen').off('input').on('input', onMemoryFrozenInput);
    $('#memory_skipWIAN').off('input').on('input', onMemorySkipWIANInput);
    $('#memory_force_overwrite').off('input').on('input', onMemoryForceOverwriteInput);
    $('#memory_hide_messages').off('input').on('input', onMemoryHideMessagesInput);
    $('#memory_hide_retain_count').off('input').on('input', onMemoryHideRetainCountInput);
    $('#summary_source').off('change').on('change', onSummarySourceChange);
    $('#memory_prompt_words').off('input').on('input', onMemoryPromptWordsInput);
    $('#memory_prompt_interval').off('input').on('input', onMemoryPromptIntervalInput);
    $('#memory_prompt').off('input').on('input', onMemoryPromptInput);
    $('#memory_update_prompt').off('input').on('input', onMemoryUpdatePromptInput);
    $('#memory_force_summarize').off('click').on('click', () => forceSummarizeChat(false));
    $('#memory_template').off('input').on('input', onMemoryTemplateInput);
    $('#memory_depth').off('input').on('input', onMemoryDepthInput);
    $('#memory_role').off('input').on('input', onMemoryRoleInput);
    $('input[name="memory_position"]').off('change').on('change', onMemoryPositionChange);
    $('#memory_prompt_words_force').off('input').on('input', onMemoryPromptWordsForceInput);
    $('#memory_prompt_level').off('change').on('change', onMemoryPromptLevelChange);
    $('#memory_prompt_builder_default').off('input').on('input', onMemoryPromptBuilderInput);
    $('#memory_prompt_builder_raw_blocking').off('input').on('input', onMemoryPromptBuilderInput);
    $('#memory_prompt_builder_raw_non_blocking').off('input').on('input', onMemoryPromptBuilderInput);
    $('#memory_prompt_restore').off('click').on('click', onMemoryPromptRestoreClick);
    $('#memory_update_prompt_restore').off('click').on('click', onMemoryUpdatePromptRestoreClick);
    $('#memory_prompt_interval_auto').off('click').on('click', onPromptIntervalAutoClick);
    $('#memory_prompt_words_auto').off('click').on('click', onPromptForceWordsAutoClick);
    $('#memory_override_response_length').off('input').on('input', onOverrideResponseLengthInput);
    $('#memory_max_messages_per_request').off('input').on('input', onMaxMessagesPerRequestInput);
    $('#memory_include_wi_scan').off('input').on('input', onMemoryIncludeWIScanInput);
    $('#summarySettingsBlockToggle').off('click').on('click', function () {
        $('#summarySettingsBlock').slideToggle(200, 'swing');
    });
}

/**
 * Filter chat messages to exclude hidden ones from the prompt.
 * @param {object} chat Array of messages
 */
globalThis.memory_interceptor = function (chat) {
    if (!extension_settings.memory.hideMessages) {
        return;
    }

    const context = getContext();
    const IGNORE_SYMBOL = context.symbols ? context.symbols.ignore : null;

    if (!IGNORE_SYMBOL) {
        console.warn('IGNORE_SYMBOL not found in context.');
        return;
    }

    const latestSummaryIndex = getIndexOfLatestChatSummary(chat);
    
    if (latestSummaryIndex === -1) {
        return;
    }

    const retainCount = extension_settings.memory.hideRetainCount;
    const totalMessages = chat.length;
    const safeZoneStartIndex = Math.max(0, totalMessages - retainCount);
    
    // We want to hide everything that is summarized AND is older than the retain window.
    // The summary itself contains the context of messages up to `latestSummaryIndex`.
    // So messages from 0 to `latestSummaryIndex` (inclusive) are candidates for hiding.
    // BUT we must respect `safeZoneStartIndex`.
    
    const hideUntilIndex = Math.min(latestSummaryIndex, safeZoneStartIndex - 1);
    
    console.log(`[Memory] Intercepting prompt. Total: ${totalMessages}, SummaryIndex: ${latestSummaryIndex}, Retain: ${retainCount}, SafeStart: ${safeZoneStartIndex}, Hiding until: ${hideUntilIndex}`);

    for (let i = 0; i < chat.length; i++) {
        if (i <= hideUntilIndex) {
            // Clone the message to avoid modifying the original chat history
            chat[i] = structuredClone(chat[i]);

            if (!chat[i].extra) {
                chat[i].extra = {};
            }

            chat[i].extra[IGNORE_SYMBOL] = true;
        }
    }

    console.log(`[Memory] Hidden ${hideUntilIndex + 1} messages from prompt.`);
};

jQuery(async function () {
    async function addExtensionControls() {
        const settingsHtml = await renderExtensionTemplateAsync('memory', 'settings', { defaultSettings });
        // Try to find summarize container or append to extension list
        const $container = $('#summarize_container');
        if ($container.length) {
            $container.append(settingsHtml);
        } else {
            $('#extensions_settings').append(settingsHtml);
        }
        setupListeners();
        $('#summaryExtensionPopoutButton').off('click').on('click', function (e) {
            doPopout(e);
            e.stopPropagation();
        });
    }

    await addExtensionControls();
    loadSettings();
    eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
    eventSource.makeLast(event_types.CHARACTER_MESSAGE_RENDERED, onChatEvent);
    for (const event of [event_types.MESSAGE_DELETED, event_types.MESSAGE_UPDATED, event_types.MESSAGE_SWIPED]) {
        eventSource.on(event, onChatEvent);
    }
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'summarize',
        callback: summarizeCallback,
        namedArgumentList: [
            new SlashCommandNamedArgument('source', 'API to use for summarization', [ARGUMENT_TYPE.STRING], false, false, '', Object.values(summary_sources)),
            SlashCommandNamedArgument.fromProps({
                name: 'prompt',
                description: 'prompt to use for summarization',
                typeList: [ARGUMENT_TYPE.STRING],
                defaultValue: '',
            }),
            SlashCommandNamedArgument.fromProps({
                name: 'quiet',
                description: 'suppress the toast message when summarizing the chat',
                typeList: [ARGUMENT_TYPE.BOOLEAN],
                defaultValue: 'false',
                enumList: commonEnumProviders.boolean('trueFalse')(),
            }),
        ],
        unnamedArgumentList: [
            new SlashCommandArgument('text to summarize', [ARGUMENT_TYPE.STRING], false, false, ''),
        ],
        helpString: 'Summarizes the given text. If no text is provided, the current chat will be summarized. Can specify the source and the prompt to use.',
        returns: ARGUMENT_TYPE.STRING,
    }));

    if (power_user.experimental_macro_engine) {
        macros.register('summary', {
            category: MacroCategory.CHAT,
            description: 'Returns the latest memory/summary from the current chat.',
            handler: () => getLatestMemoryFromChat(getContext().chat),
        });
    } else {
        // TODO: Remove this when the experimental macro engine is replacing the old macro engine
        MacrosParser.registerMacro('summary',
            () => getLatestMemoryFromChat(getContext().chat),
            'Returns the latest memory/summary from the current chat.');
    }
});
