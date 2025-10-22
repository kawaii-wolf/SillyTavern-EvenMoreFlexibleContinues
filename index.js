//import { Generate, callPopup, saveChatConditional, SlashCommandNamedArgument } from '../../../../script.js';
//    delay,

import { saveChatDebounced } from '../../../../script.js';

const {
    chat,
    messageFormatting, substituteParams,
    eventSource, event_types,
    extensionSettings, saveSettingsDebounced,
    SlashCommand, SlashCommandParser, ARGUMENT_TYPE, SlashCommandArgument,
} = SillyTavern.getContext();

const log = (...msg) => { console.log('[EMFC]', ...msg); }
const chatDump = () => { log("DEBUG DUMP",chat); return ""; }
const metaDump = () => { const message = chat.slice(-1)[0]; log("DEBUG META", message.continues, message.continues_head, extensionSettings.emfc); }

///////////////////////////////////////////////////////////////////////////////////
// Continue Logic

/**
 *
 * (adjusted) chat object structure
 *
 * [
 *     {
 *         // Existing
 *         is_user: false,                         // Only act on non-user generated content
 *         mes: "Full chat string",                // Current Full text string to be rendered. Should match swipes when updated
 *         swipes: ["Base String per swipe", ...], // Full text strings per swipe. Should match mes for swipe_id when updated
 *         swipe_id: 0,                            // Index of swipes for current swipe.
 *
 *         // Added by EMFC
 *         continues: [                            // Tree root for recursive {mes,continues} objects
 *             {                                   // - mes holds generated full SStext for a continue
 *                 mes: "generated continue text"  // - each continue adds a child
 *                 continues: [...]                // - each regen adds a sibling
 *             }                                   // - Top level is base for each sSwipe
 *         ],
 *         continues_head: [[ 0, 1, 2, ...], ...]  // pointer heads for current mes (one for each swipe).
 *     }, ...                                      // - Traverse continues array to derive msg
 * ]
 *
 * continues_head example:
 *
 *  Ex: [ [], [ 1 2 0] ]
 *
 *      For swipe_id = 0, mes stored in: message.continues.mes
 *      For swipe_id = 1, mes stored in: message.continues[1].continues[2].continues[0].mes
 *
 * Basic Operations
 * - Set the message type & metadata within onGenerationStarted for use in onGenerationStopped
 * - Set head within onGenerationStopped for the location to write
 * - New (normal) generations start with an empty continue tree
 * - New (swipe) generations add to the base level of the continue tree
 * - New (continue) generations add a child to the location at the current head
 * - Undo moves the head one level up.
 * - Regens performs an undo to add a new sibling via (continue) generation
 * - History use move the head to the appropriate node within the continue tree and update mes/swipes accordingly
 * - Edit - set continues to the currently edited msg
 *
 * Notes:
 * - Unless edited, a parent mes in continues will be a prefix to all children
 */

// Save generation details from onGenerationStarted
const generationDetails = {
    type: null
};

// on GENERATION_STARTED event handler.
const onGenerationStarted = async(type, _, dryRun) => {

    if (dryRun) return;

    if (type === undefined || type == 'regenerate' || type == "impersonate")
    {
        generationDetails.type = 'normal';
    }
    else if (type == "continue")
    {
        generationDetails.type = type;
    }
    else if (type == "swipe")
    {
        generationDetails.type = type;
    }

    log("OK, Started,", type, generationDetails);
};

// on GENERATION_STOPPED + related event handlers for finishing/terminating generation events
const onGenerationStopped = async(message_id)=>{

    log ("Stopping ", generationDetails, message_id);

    // Grab the latest message and update metadata
    const message = chat[message_id];

    // Skip for inprogress message placeholder
    if (message.mes == '...') return;

    if ( message.continues === undefined || generationDetails.type == 'normal')
    {
        // Effectively new message, initialize continues data.
        message.continues = [ ];
        message.continues_head = [ ];

        for (let i = 0; i < message.swipes.length; i++)
        {
            message.continues.push( { mes: message.swipes[i], continues: [] } );
            message.continues_head.push([]);
        }
    }
    else if (generationDetails.type == 'swipe')
    {   // New swipe. Push swipe metadata to root continues.

        if (message.swipe_id == message.continues.length)
        {
            message.continues.push( { mes: message.mes, continues: [] } );
            message.continues_head.push( [] );
        }
        else
            message.continues[swipe_id] = message.mes;
    }
    else if (generationDetails.type == 'continue')
    {   // Continue. Traverse continues and push metadata as the last child to the current head

        log("continue: ", message.mes);

        let ptr = message.continues[message.swipe_id];
        for (let branch of message.continues_head[message.swipe_id])
            ptr = ptr.continues[branch];

        // No new messaging, skip this iteration
        if (message.mes == ptr.mes) return;

        message.continues_head[message.swipe_id].push(ptr.continues.length)
        ptr.continues.push( { mes: message.mes, continues: [] } );
    }

    purgeContinues();
    saveChatDebounced();
    RenderButtonGroups();
};

// on click/command to undo. set the last arg to true to skip emits
const onUndo = async (...args /* , skip_emit = false */) => {
    if (IsBusy()) return;

    const skipEmit = ( args.length == 0 ? false : (args[args.length - 1] === true) );
    if (! skipEmit) log('undo');

    if (chat.length == 0) return;

    const message_id = chat.length - 1;
    const message = chat[message_id];
    const swipe_id = message.swipe_id;

    // Cannot undo at the base of message (or unitilitialized messages)
    if (message.continues_head === undefined || message.continues_head.length == 0) return;

    // Pop the head pointer, moving to the parent continue
    message.continues_head[swipe_id].pop();

    // Set the current message to the head's message and rerender.
    let ptr = message.continues[swipe_id];
    for (let branch of message.continues_head[swipe_id])
        ptr = ptr.continues[branch];
    message.mes = ptr.mes;

    if(!skipEmit)
        eventSource.emit(event_types.MESSAGE_EDITED, message_id);
    ReRenderLastMessage();
}

// on click/command to regen
const onRegen = async () => {
    log('regen');

    if (IsBusy()) return;

    // Undo & continue
    onUndo(true);
    $('#option_continue').trigger('click');
    //await Generate('continue');
}

// on click to continue
const onContinue = async () => {
    log('continue');
    if (IsBusy()) return;
    $('#option_continue').trigger('click');};

// on click/command to set continue position (cotinue history)
const onSetHead = (_, head) => {

    log("setting head",head);
    if (IsBusy()) return;

    // Regex Test for valid formatting
    if (!head.match(/^[0-9]+(\s*,\s*[0-9]+)*$/))
    {
        log("setHead invalid formatting: ", head);
        return;
    }

    // Test for valid parsing
    let target;
    try // Parse head for valid format: [swipe_id, ...continues_head]
    {
        target = JSON.parse("[" + head + "]");
    } catch (error) { log("setHead unable to parse:", head); return; }

    // Validate target values

    if (target.length == 0) return;

    const message_id = chat.length - 1;
    const message = chat[message_id];
    const swipe_id = target.shift();
    if (swipe_id < 0 || swipe_id >= message.swipes.length)
    {
        log("setHead swipe_id too high,",swipe_id, "not within 0 -", message.swipes.length);
        return;
    }

    if (message.continues === undefined) return;

    // Step through and validate each index in target is valid

    let ptr = message.continues[swipe_id];
    for (let branch of target)
    {
        if (branch < 0 || branch >= ptr.continues.length)
        {
            log("setHead index ", branch, "of", head, "too high for", target);
            return;
        }
        ptr = ptr.continues[branch];
    }

    // Okay, head is valid, overwrite and apply.
    message.continues_head[swipe_id] = target;

    ptr = message.continues[swipe_id];
    for (let branch of message.continues_head[swipe_id])
        ptr = ptr.continues[branch];
    message.mes = ptr.mes;

    eventSource.emit(event_types.MESSAGE_EDITED, message_id);
    ReRenderLastMessage();
}

// on MESSAGE_EDITED event handler. Save message back to continues
const onMessageEdited = async (message_id) => {

    const message = chat[message_id];
    const swipe_id = message.swipe_id;

    if (message.continues === undefined) return;

    // Save current message back into continues.
    let ptr = message.continues[swipe_id];
    for (let branch of message.continues_head[swipe_id])
        ptr = ptr.continues[branch];
    ptr.mes = message.mes;

    purgeContinues();
    saveChatDebounced();
}

// Clear out old continues data from chat history
const purgeContinues = () => {
    let keep = extensionSettings.emfc['emfc--continuesRetention'];
    let message_id = chat.length - 1;

    if (keep == 0) return;
    while (message_id >= 0) {
        if (chat[message_id].continues_head)
        {
            if (keep > 0)
                keep--;
            else {
                delete chat[message_id].continues_head;
                delete chat[message_id].continues;
                log('Purging message id', message_id);
            }
        }
        message_id--;
    }
}

///////////////////////////////////////////////////////////////////////////////////
// UI & ST Work

// Avoid operations when actively generating
const IsBusy = () => {
    const el = document.querySelector('.mes_stop');
    return el.offsetHeight !== 0 || el.offsetWidth !== 0;
}

// Load extension_settings
const defaultSettings = {
    "emfc--refreshHotkey": '',
    "emfc--buttonsTop": true,
    "emfc--buttonsBottom": true,
    "emfc--buttonsUndo": true,
    "emfc--buttonsRegen": true,
    "emfc--buttonsRedo": true,
    "emfc--buttonsHistory": true,
    "emfc--buttonPlacementUndo": "Both",
    "emfc--buttonPlacementRegen": "Both",
    "emfc--buttonPlacementRedo": "Both",
    "emfc--buttonPlacementHistory": "Both",
    "emfc--continuesRetention": 0,
    "emfc--topScale": 2,
    "emfc--bottomScale": 1,
};

// Initialize any empty settings
function LoadSettings() {
    if ( ! extensionSettings.emfc )
        extensionSettings.emfc = {};
    for (const [k, v] of Object.entries(defaultSettings))
        if ( extensionSettings.emfc[k] === null || extensionSettings.emfc[k] === undefined)
            extensionSettings.emfc[k] = v;
    saveSettingsDebounced();
}

// Re-render last text message if mes is altered outside of a generation (Ex: Undo, history, etc)
const ReRenderLastMessage = () => {

    // sanity check, don't operate on empty chat.
    if (chat.length == 0) return;

    const message = chat[chat.length -1];
    const txt = messageFormatting (
        substituteParams(message.mes),
        message.name,
        false,
        message.is_user,
        null
    );
    document.querySelector('#chat .last_mes .mes_text').innerHTML = txt;
}

// Create a hover overlay that dims last continue if possible in current last message
const onHoverHighlight = () => {
    if (IsBusy()) return;

    const message = chat[chat.length - 1];
    const swipe_id = message.swipe_id;

    // Make sure there's continue data'
    if (!message.continues_head || message.continues_head[swipe_id].length == 0)
        return;

    // Get pointer to parent message
    let ptr = message.continues[swipe_id];
    for (let i = 0; i < message.continues_head[swipe_id].length - 1; i++)
        ptr = ptr.continues[message.continues_head[swipe_id][i]];

    // Make sure parent is a prefix of current message
    if (!message.mes.startsWith(ptr.mes)) return;

    const text = messageFormatting(
        substituteParams(ptr.mes),
        message.name,
        false,
        message.is_user
    );

    // Add hover element to dim and overlay with copy of prefix parent message
    const lastMessage = document.querySelector('#chat .last_mes .mes_text');
    lastMessage.classList.add('emfc--hover');

    const overlay = document.createElement('div');
    overlay.classList.add('emfc--hoverOverlay');
    overlay.innerHTML = text;
    overlay.style.padding = window.getComputedStyle(lastMessage).padding;

    lastMessage.append(overlay);
}

// Remove hovering overlays/dimming
const onUnHoverHighlight = () => {
    document.querySelectorAll('.emfc--hoverOverlay').forEach( (e) => { e.remove(); } );
    document.querySelectorAll('.emfc--hover').forEach( (e) => { e.classList.remove('emfc--hover'); } );
}

// Render HTML settings
const RenderSettings = () => {
    // Set HTML for settings
    const html = `
    <div class="emfc--settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Even More Flexible Continues</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content" style="font-size:small;">
                <label class="flex-container">
                    <input type="checkbox" id="emfc--buttonsTop"> <span>Show buttons at the top of a message</span>
                </label>
                <label class="flex-container">
                    <input type="checkbox" id="emfc--buttonsBottom"> <span>Show buttons at the bottom of a message</span>
                </label>
                <label class="flex-container">
                    <select class="emfc--select" id="emfc--buttonPlacementUndo"></select>
                    <input type="checkbox" id="emfc--buttonsUndo"> <span>Show Undo button</span>
                </label>
                <label class="flex-container">
                    <select class="emfc--select" id="emfc--buttonPlacementRegen"></select>
                    <input type="checkbox" id="emfc--buttonsRegen"> <span>Show Regen button</span>
                </label>
                <label class="flex-container">
                    <select class="emfc--select" id="emfc--buttonPlacementRedo"></select>
                    <input type="checkbox" id="emfc--buttonsRedo"> <span>Show Redo button</span>
                </label>
                <label class="flex-container">
                    <select class="emfc--select" id="emfc--buttonPlacementHistory"></select>
                    <input type="checkbox" id="emfc--buttonsHistory"> <span>Show History button</span>
                </label>
                <label for="emfc--refreshHotkey" class="flex-container">
                    <span>Regen Hotkey</span>
                    <span class="fa-solid fa-circle-info opacity50p" title="Global Hotkey. Press to Regen last message continue."></span>
                    <a href="https://www.keecode.com/" target="_blank">Cheat Sheet</a>
                </label>
                <input type="text" id="emfc--refreshHotkey" class="text_pole textarea_compact">
                <label for="emfc--continuesRetention" class="flex-container">
                    <span>Number of messages to keep continues</span>
                    <span class="fa-solid fa-circle-info opacity50p" title="Set to 0 to keep all continue data. Any higher number will keep the last NUMBER messages of continue data. 1 will keep only the current/latest message."></span>
                </label>
                <input type="text" id="emfc--continuesRetention" class="text_pole textarea_compact">

                <label for="emfc--topScale" class="flex-container">
                    <span>Top Button Scale</span>
                    <span class="fa-solid fa-circle-info opacity50p" title="A decimal number to scale up top button size. Default: 2"></span>
                </label>
                <input type="text" id="emfc--topScale" class="text_pole textarea_compact">

                <label for="emfc--bottomScale" class="flex-container">
                    <span>Buttom Button Scale</span>
                    <span class="fa-solid fa-circle-info opacity50p" title="A decimal number to scale up bottom button size. Default: 1"></span>
                    </label>
                <input type="text" id="emfc--bottomScale" class="text_pole textarea_compact">
            </div>
        </div>
    </div>
    `;
    document.querySelector('#extensions_settings').insertAdjacentHTML('beforeend',html);

    // Add Options for all select boxes dynamically
    for (const select of document.querySelectorAll('.emfc--select')) {
        for (const orientation of ["Top","Bottom","None","Both"]) {
            const opt = document.createElement('option');
            opt.setAttribute('value',orientation);
            opt.text = orientation;
            select.append(opt);
        }
    }

    // Set optional regen hotkey
    const hotkey_txt = document.querySelector('#emfc--refreshHotkey');
    hotkey_txt.value = extensionSettings.emfc['emfc--refreshHotkey'] ?? defaultSettings['emfc--refreshHotkey'];
    hotkey_txt.addEventListener('change',() => {
        log('Setting change for','hotkey',hotkey_txt.value);
        extensionSettings.emfc['emfc--refreshHotkey'] = hotkey_txt.value;
        saveSettingsDebounced();
    });

    // Set Continues retention settings
    const retention = document.querySelector('#emfc--continuesRetention');
    retention .value = extensionSettings.emfc['emfc--continuesRetention'] ?? defaultSettings['emfc--continuesRetention'];
    retention.addEventListener('change', () => {
        log('Setting change for','continue retention',retention.value);
        const r = parseInt(retention.value);
        if (r === NaN || r < 0) return;
        extensionSettings.emfc['emfc--continuesRetention'] = r;
        saveSettingsDebounced();
    });

    // Set show/hide for efmc--root button groups
    const buttonGroups = [
        "emfc--buttonsTop",
        "emfc--buttonsBottom"
    ];
    for (const group of buttonGroups) {
        const control = document.querySelector("#" + group);
        control.checked = extensionSettings.emfc[group] ?? defaultSettings[group];
        control.addEventListener('click', () => {
            log("Setting change for", group, control.checked);
            extensionSettings.emfc[group] = control.checked;
            saveSettingsDebounced();
            RenderButtonGroups();
        });
    }

    // Add controls for button scale
    const buttonScales = [
        "emfc--topScale",
        "emfc--bottomScale"
    ];
    for (const scale of buttonScales) {
        const control = document.querySelector("#" + scale);
        control.value = extensionSettings.emfc[scale] ?? defaultSettings[scale];
        control.addEventListener('change', () => {
            log("Setting change for", scale, control.value);
            const r = parseFloat(control.value);
            if (r === NaN || r < 0) return;
            extensionSettings.emfc[scale] = r;
            saveSettingsDebounced();
            AdjustButtonScale();
        });
    }

    // Set show/hide for all emfc--action elements
    const toggableActionsTemp = {
        "emfc--buttonsUndo": "emfc--undo",
        "emfc--buttonsRegen": "emfc--regen",
        "emfc--buttonsRedo": "emfc--redo",
        "emfc--buttonsHistory": "emfc--history"
    };
    for (const [label, action] of Object.entries(toggableActionsTemp)) {
        const control = document.querySelector('#' + label);
        control.checked = extensionSettings.emfc[label] ?? defaultSettings[label];
        control.addEventListener('click', () => {
            log('Setting change for', label, control.checked);
            extensionSettings.emfc[label] = control.checked;
            saveSettingsDebounced();

            document.querySelectorAll('.' + action).forEach( (e) => {
                e.style.display = (control.checked ? '' : 'none');
            });
        });
    }

    // Set show/hide for all emfc--action elements
    const toggableActions = {
        "emfc--buttonPlacementUndo": "emfc--undo",
        "emfc--buttonPlacementRegen": "emfc--regen",
        "emfc--buttonPlacementRedo": "emfc--redo",
        "emfc--buttonPlacementHistory": "emfc--history"
    };
    for (const [label, action] of Object.entries(toggableActions)) {
        const control = document.querySelector('#' + label);
        control.value = extensionSettings.emfc[label] ?? defaultSettings[label];
        control.addEventListener('change', () => {
            log('Setting change for', label, control.value);
            extensionSettings.emfc[label] = control.value;
            saveSettingsDebounced();

            // Change control display
            document.querySelectorAll('.' + action).forEach( (e) => {
                //e.style.display = (control.checked ? '' : 'none');
            });
        });
    }
}

// Renders buttons as appropriate/needed for chat messages
const RenderButtonGroups = () => {

    // Generate/remove top/bottom buttons depending on settings
    const chatElements = Array.from(document.querySelectorAll('#chat .mes[is_user="false"][is_system="false"]'));
    for (const chatElement of chatElements){
        const chatElementTop = chatElement.querySelector('.name_text').parentElement;
        const chatElementBot = chatElement;
/*

        // If top buttons enabled and chat element doesn't have buttons, add them'
        if (extensionSettings.emfc['emfc--buttonsTop'] && !chatElement.querySelector('.emfc--root[data-emfc-orientation="top"]'))
            chatElementTop.append(BuildButtonsFor(chatElement,'top'));
        // If they are disabled but exist, remove them
        else if (!extensionSettings.emfc['emfc--buttonsTop'] && chatElement.querySelector('.emfc--root[data-emfc-orientation="top"]'))
            chatElementTop.querySelector('.emfc--root[data-emfc-orientation="top"]').remove();

        // If bottom buttons enabled and chat element doesn't have buttons, add them'
        if (extensionSettings.emfc['emfc--buttonsBottom'] && !chatElement.querySelector('.emfc--root[data-emfc-orientation="bottom"]'))
            chatElementBot.append(BuildButtonsFor(chatElement,'bottom'));
        // If they are disabled but exist, remove them
        else if (!extensionSettings.emfc['emfc--buttonsBottom'] && chatElement.querySelector('.emfc--root[data-emfc-orientation="bottom"]'))
            chatElementBot.querySelector('.emfc--root[data-emfc-orientation="bottom"]').remove();
*/
        if (!chatElement.querySelector('.emfc--root[data-emfc-orientation="top"]'))
            chatElementTop.append(BuildButtonsFor(chatElement,'top'));
        if (!chatElement.querySelector('.emfc--root[data-emfc-orientation="bottom"]'))
            chatElementBot.append(BuildButtonsFor(chatElement,'bottom'));
    }
}

// Build UI button sets for RenderButtonsAll
const BuildButtonsFor = (chatElement, buttonOrientation) => {

    const buttonGroup = document.createElement('div');
    const message_id = chatElement.getAttribute("mesid");

    const buttons = [
        {
            class: 'emfc--undo',
            icon: "fa-clock-rotate-left",
            title: "Undo last continue",
            setting: "emfc--buttonsUndo",
            hover: true,
            event: onUndo,
        },{
            class: 'emfc--regen',
            icon: "fa-arrow-right-rotate",
            title: "Regen last continue",
            setting: "emfc--buttonsRegen",
            hover: true,
            event: onRegen,
        },{
            class: 'emfc--redo',
            icon: "fa-arrow-up-wide-short",
            title: "Redo a previous regen/continue",
            setting: "emfc--buttonsRedo",
            hover: true,
            event: () => { RenderHistoryMenu(message_id, true, buttonGroup); },
        },{
            class: 'emfc--history',
            icon: "fa-table-list",
            title: "Show History for all continues",
            setting: "emfc--buttonsHistory",
            hover: false,
            event: () => { RenderHistoryMenu(message_id, false, buttonGroup); },
        }
    ];

    // Set properties for button group div and add buttons to group.
    buttonGroup.classList.add('emfc--root');
    buttonGroup.setAttribute('data-emfc-orientation', buttonOrientation);

    for (const button of buttons) {
        const control = document.createElement('span');
        control.classList.add('emfc--action','fa-solid');
        control.classList.add(button.class);
        control.classList.add(button.icon);
        control.style.setProperty('--scale-top', extensionSettings.emfc['emfc--topScale'] );
        control.style.setProperty('--scale-bottom', extensionSettings.emfc['emfc--bottomScale'] );
        control.title = button.title;
        control.style.display = (extensionSettings.emfc[button.setting] ? '' : 'none');
        control.setAttribute("data-emfc-orientation", buttonOrientation);
        control.addEventListener('click', button.event);
        if(button.hover) {
            control.addEventListener('pointerenter',onHoverHighlight);
            control.addEventListener('pointerleave',onUnHoverHighlight);
        }
        buttonGroup.append(control);
    }
    return buttonGroup;
}

const AdjustButtonScale = () => {
    document.querySelectorAll('.emfc--action').forEach( (control) => {
        control.style.setProperty('--scale-top', extensionSettings.emfc['emfc--topScale'] );
        control.style.setProperty('--scale-bottom', extensionSettings.emfc['emfc--bottomScale'] );
    });
}

// Render blocking menu for continues History/Redo.
const RenderHistoryMenu = (message_id, flat, buttons) => {

    log("Rendering History for", message_id, "type",(flat? 'Redo' : 'History'),"around", buttons);
    const swipe_id = chat[message_id].swipe_id;
    const message = chat[message_id];

    // Have something to render for the user so functionality appears working.
    if (message.continues === undefined) {
        message.continues = [ ];
        message.continues_head = [ ];

        for (let i = 0; i < message.swipes.length; i++)
        {
            message.continues.push( { mes: message.swipes[i], continues: [] } );
            message.continues_head.push([]);
        }
    }

    // Generate content window and set active child highlights
    let content;
    if (flat) {
        // Travel to the parent node of continue_head
        let lastMessage = "";
        let ptr = message.continues[swipe_id];
        let head = "" + swipe_id;
        for (let i = 0; i < message.continues_head[swipe_id].length - 1; i++) {
            lastMessage = ptr.msg;
            ptr = ptr.continues[message.continues_head[swipe_id][i]];
            head += "," + message.continues_head[swipe_id][i];
        }
        // Generate flat and highlight last node of continue head
        content = recursiveHistoryTreeBuild(ptr, lastMessage, head, true);
        if (message.continues_head[swipe_id].length > 0)
        {
            const last_id = message.continues_head[swipe_id][message.continues_head[swipe_id].length - 1];
            content.querySelector('ul').children[last_id].classList.add('emfc--active');
        }
    } else {
        // Generate full tree
        content = recursiveHistoryTreeBuild(message.continues[swipe_id], "", ("" + swipe_id), false);

        // Travel along continue_head and highlight.
        let ptr = content.querySelector('ul');
        for (let branch of message.continues_head[swipe_id]) {
            ptr.children[branch].classList.add('emfc--active');
            ptr = ptr.children[branch].querySelector('ul');
        }
    }

    // Create full (self closing) screen blocker and position content by button groups
    const blocker = document.createElement('div');
    blocker.classList.add('emfc--ctx-blocker');
    blocker.addEventListener('click', ()=>{ blocker.remove(); });
    blocker.append(content);
    const rect = buttons.getBoundingClientRect();
    content.style.setProperty('--triggerTop', `${rect.bottom}px`);
    content.style.setProperty('--triggerRight', `${rect.left}px`);
    content.classList[rect.top > window.innerHeight / 2 ? 'add' : 'remove']('emfc--flipV');
    document.body.append(blocker);
}

// Recurive build for entire tree for all continues of a swipe. Stop recursion after first recurse if flat
const recursiveHistoryTreeBuild = (ptr, parentText, path, flat, stop = false) => {

    // Container element
    const el = document.createElement('div');
    el.classList.add('emfc--tree');
    el.classList.add('list-group');
    el.classList.add('emfc--ctx-item');

    // Set text linkable text content, trunkating parents if prefixed. Will be the case unless edited
    let text = ptr.mes;
    if (text.startsWith(parentText))
        text = text.substring(parentText.length); //
    const textLink = document.createElement('div');
    textLink.classList.add('emfc--treeText');
    textLink.textContent = text;
    textLink.addEventListener('click', ()=>{ onSetHead ("", path); } );
    el.append(textLink);

    // For flat trees, don't recurse past the first set of children'
    if (stop) return el;

    // If continues, create ui + li for each child continues
    if (ptr.continues.length > 0) {
        const ul = document.createElement('ul');
        ul.classList.add('emfc--children');
        for (let i = 0; i < ptr.continues.length; i++) {
            const li = document.createElement('li');
            li.classList.add('list-group-item');
            if (flat)
                li.append(recursiveHistoryTreeBuild(ptr.continues[i], ptr.mes, path + ',' + i, flat, true));
            else
                li.append(recursiveHistoryTreeBuild(ptr.continues[i], ptr.mes, path + ',' + i, flat, false));
            ul.append(li);
        }
        el.append(ul);
    }
    return el;
};

// On application intialized, load settings and begin event/command registration.
eventSource.on(event_types.APP_READY, ()=>{

    LoadSettings();
    RenderSettings();

    let registeredEvents = {
        GENERATION_STARTED: onGenerationStarted,
        CHARACTER_MESSAGE_RENDERED: onGenerationStopped,
        MESSAGE_EDITED: onMessageEdited,
        USER_MESSAGE_RENDERED: RenderButtonGroups,
        CHAT_CHANGED: RenderButtonGroups,
        MESSAGE_DELETED: RenderButtonGroups,
        MESSAGE_SWIPED: RenderButtonGroups,
    };

    for (const [e, f] of Object.entries(registeredEvents))
        eventSource.on(event_types[e], async(...args) => { log(e, args); f(...args); });

    let registeredCommands = [
        {
            name: "emfc-dump",
            callback: chatDump,
            helpString: "Debug object dump of all chat message objects",
        },
        {
            name: "emfc-meta",
            callback: metaDump,
            helpString: "Debug dump of last chat emfc metadata objects"
        },
        {
            name: "emfc-undo",
            callback: onUndo,
            helpString: "Undo last continue",
        },
        {
            name: "emfc-regen",
            callback: onRegen,
            helpString: "Regen last continue",
        },
        {
            name: "emfc-sethead",
            callback: onSetHead,
            helpString: "Sets continue head for the current/last message. Must be a string of: 'swipe_id,continues ...' ex: '0' or '0,0,1'",
            unnamedArgumentList: [
                SlashCommandArgument.fromProps({
                    description: "comma separated list for continues_head: '[swipe_id, continue_index, continue_index, ...]'",
                    typeList: [ARGUMENT_TYPE.STRING],
                    isRequired: true,
                })
            ]
        },
    ];

    // Setup hotkey listener
    document.body.addEventListener('keyup', function (e) {
        if(extensionSettings.emfc['emfc--refreshHotkey'] === undefined || extensionSettings.emfc['emfc--refreshHotkey'].length == 0)
            return;
        if(e.code === extensionSettings.emfc['emfc--refreshHotkey'])
            onRegen();
    });

    for (const command of registeredCommands)
        SlashCommandParser.addCommandObject(SlashCommand.fromProps(command));

    log('Initilization Complete');
});
