import { Generate, callPopup, chat, eventSource, event_types, messageFormatting, saveChatConditional, saveChatDebounced, saveSettingsDebounced, substituteParams } from '../../../../script.js';
import { extension_settings } from '../../../extensions.js';
import { delay } from '../../../utils.js';

import { SlashCommandParser } from '../../../slash-commands/SlashCommandParser.js';
import { SlashCommand } from '../../../slash-commands/SlashCommand.js';
import { ARGUMENT_TYPE, SlashCommandArgument, SlashCommandNamedArgument } from '../../../slash-commands/SlashCommandArgument.js';

const log = (...msg) => { console.log('[EMFC]', ...msg); }

const chatDump = () => { log("DEBUG DUMP",chat); return ""; }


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
 *             {                                   // - mes holds generated text fragment for a continue
 *                 mes: "generated continue text"  // - each continue adds a child
 *                 continues: [...]                // - each regen adds a sibling
 *             }                                   // - Top level is base for each swipe
 *         ],
 *         continue_head: [[ 0, 1, 2, ...], ...]   // pointer heads for current mes (one for each swipe).
 *     }, ...                                      // - Traverse continues array to derive msg
 * ]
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
 * - Edit - TBD
 */

// Save generation details from onGenerationStarted
const generationDetails = {
    type: null,
    next_swipe: null
};

// on GENERATION_STARTED event handler.
const onGenerationStarted = async(type, namedArgs, dryRun) => {

    if (dryRun) return;

    if (type === undefined)
    {
        generationDetails.type = 'normal';
        generationDetails.next_swipe = null;
    }
    else if (type == "continue")
    {
        generationDetails.type = type;
        generationDetails.next_swipe = null
    }
    else if (type == "swipe")
    {
        generationDetails.type = type;
        generationDetails.next_swipe = chat.slice(-1)[0].swipes.length;
    }

    log("OK, Started,", type, generationDetails);
};

// on GENERATION_STOPPED + related event handlers for finishing/terminating generation events
const onGenerationStopped = async(message_id)=>{

    log ("Stopping ", generationDetails, message_id);

    return;

    // Grab the latest message and update metadata
    //const message = chat.slice(-1)[0];

//    let message = chat.slice(-1)[0];
    let message = chat[chat.length -1];

    while ( message.continues === undefined ) {
        log ("Waiting on continues data.")
        await delay (100);
        message = chat[chat.length -1];
    }

    if (generationDetails.type == 'normal')
    {   // New message, initialize EMFC metadata to message

        message.continues = [ { mes: '', continues: [] } ];
        message.continues_head = [ [] ];
    }
    else if (generationDetails.type == 'swipe')
    {   // New swipe. Push swipe metadata to root continues.

        message.continues.push( { mes: '', continues: [] } );
        message.continues_head.push( [] );
    }
    else if (generationDetails.type == 'continue')
    {   // Continue. Traverse continues and push metadata as a child to the current head

        let ptr = message.continues[message.swipe_id];
        for (let step of message.continues_head[message.swipe_id])
            ptr = ptr.continues[step];
        message.continues_head[message.swipe_id].push(ptr.continues.length)
        ptr.continues.push( { mes: '', continues: [] } );
    }

    let ptr = message.continues[message.swipe_id];
    for (let step of message.continues_head[message.swipe_id])
        ptr = ptr.continues[step];

    ptr.mes = message.mes;

    log('GEN STOPPED',message);
};

// on click/command to undo
const onUndo = () => {
    log('undo');
}

// on click/command to set continue position (cotinue history)
const onSetHead = (swipe_id, continue_head) => {
    log("setHead", swipe_id, continue_head);
}


///////////////////////////////////////////////////////////////////////////////////
// UI & ST Work

// load extension_settings
const defaultSettings = { buttonsTop: true, buttonsBottom: true, hotkey: '' };
function LoadSettings() {
    if ( ! extension_settings.emfc )
        extension_settings.emfc = {};
    for (const [k, v] of Object.entries(defaultSettings))
        if ( extension_settings.emfc[k] == null )
            extension_settings.emfc[k] = v;
    saveSettingsDebounced();
}

// Render HTML settings
const RenderSettings = () => {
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
                <label for="emfc--refreshHotkey" class="flex-container"><span>Refresh Hotkey</span></label>
                <input type="text" id="emfc--refreshHotkey" class="text_pole textarea_compact"> <a href="https://developer.mozilla.org/en-US/docs/Web/API/UI_Events/Keyboard_event_key_values">Cheat Sheet</a>
            </div>
        </div>
    </div>
    `;
    document.querySelector('#extensions_settings').insertAdjacentHTML('beforeend',html);

    const top = document.querySelector('#emfc--buttonsTop');
    top.checked = extension_settings.emfc.buttonsTop ?? true;
    top.addEventListener('click', ()=>{
        log('Setting change for','buttonsTop',top.checked);
        extension_settings.emfc.buttonsTop = top.checked;
        saveSettingsDebounced();
        RenderButtonsAll();
    });

    const bot = document.querySelector('#emfc--buttonsBottom');
    bot.checked = extension_settings.emfc.buttonsBottom ?? true;
    bot.addEventListener('click', ()=>{
        log('Setting change for','buttonsBottom',bot.checked);
        extension_settings.emfc.buttonsBottom = bot.checked;
        saveSettingsDebounced();
        RenderButtonsAll();
    });

    const hotkey_txt = document.querySelector('#emfc--refreshHotkey');
    hotkey_txt.value = extension_settings.emfc.hotkey ?? '';
    hotkey_txt.addEventListener('change',()=>{
        log('Setting change for','hotkey',hotkey_txt.value);
        extension_settings.emfc.hotkey = hotkey_txt.value;
        saveSettingsDebounced();
    });
}

// Build UI button sets for RenderButtonsAll
const BuildButtonsFor = (chatElement, buttonOrientation) => {

    const buttonSet = document.createElement('div'); {
        buttonSet.classList.add('emfc--root');
        buttonSet.setAttribute('data-emfc-orientation', buttonOrientation);

        const undoButton = document.createElement('span'); {
            undoButton.classList.add('emfc--undo');
            undoButton.classList.add('emfc--action');
            undoButton.textContent = '↶';
            undoButton.title = "Remove last continue";
        };
        buttonSet.append(undoButton);

        const regenButton = document.createElement('span'); {
            regenButton.classList.add('emfc--regen');
            regenButton.classList.add('emfc--action');
            regenButton.textContent = '↻';
            regenButton.title = "Regenerate last continue";
        };
        buttonSet.append(regenButton);

        const swipesButton = document.createElement('span'); {
            swipesButton.classList.add('emfc--swipes');
            swipesButton.classList.add('emfc--action');
            swipesButton.textContent = '▤';
            swipesButton.title = 'Show continues'

        };
        buttonSet.append(swipesButton);

    }
    return buttonSet;
}

// Renders buttons as appropriate/needed for all chat messaging
const RenderButtonsAll = () => {

    // Generate/remove top/bottom buttons depending on settings
    const chatElements = Array.from(document.querySelectorAll('#chat .mes'));
    for (const chatElement of chatElements){
        const chatElementTop = chatElement.querySelector('.name_text').parentElement;
        const chatElementBot = chatElement;

        // If top buttons enabled and chat element doesn't have buttons, add them'
        if (extension_settings.emfc.buttonsTop && !chatElement.querySelector('.emfc--root[data-emfc-orientation="top"]'))
            chatElementTop.append(BuildButtonsFor(chatElement,'top'));
        // If they are disabled but exist, remove them
        else if (!extension_settings.emfc.buttonsTop && chatElement.querySelector('.emfc--root[data-emfc-orientation="top"]'))
            chatElementTop.querySelector('.emfc--root[data-emfc="top"]').remove();

        // If bottom buttons enabled and chat element doesn't have buttons, add them'
        if (extension_settings.emfc.buttonsBottom && !chatElement.querySelector('.emfc--root[data-emfc-orientation="bottom"]'))
            chatElementBot.append(BuildButtonsFor(chatElement,'bottom'));
        // If they are disabled but exist, remove them
        else if (!extension_settings.emfc.buttonsBottom && chatElement.querySelector('.emfc--root[data-emfc-orientation="bottom"]'))
            chatElementBot.querySelector('.emfc--root[data-emfc="bottom"]').remove();
    }

}

const noopt = () => { };

// On application intialized, load settings and begin event/command registration.
eventSource.on(event_types.APP_READY, ()=>{

    LoadSettings();
    RenderSettings();
    RenderButtonsAll();

    let registeredEvents = {
        GENERATION_STARTED: onGenerationStarted,
//        GENERATION_STOPPED: onGenerationStopped,
        CHARACTER_MESSAGE_RENDERED: onGenerationStopped,
//        USER_MESSAGE_RENDERED: onGenerationStopped,
        MESSAGE_EDITED: noopt,
        CHAT_CHANGED: noopt,
        MESSAGE_DELETED: noopt,
        MESSAGE_SWIPED: noopt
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
            name: "emfc-undo",
            callback: onUndo,
            helpString: "Undo last continue",
        },
        {
            name: "emfc-sethead",
            callback: onSetHead,
            helpString: "Undo last continue",
            unnamedArgumentList: [
                SlashCommandArgument.fromProps({
                    description: "swipe_id",
                    typeList: [ARGUMENT_TYPE.STRING],
                    isRequired: true,
                }),
                SlashCommandArgument.fromProps({
                    description: "continue_head",
                    typeList: [ARGUMENT_TYPE.INT],
                    isRequired: true,
                }),
            ]
        },
    ];

    for (const command of registeredCommands)
        SlashCommandParser.addCommandObject(SlashCommand.fromProps(command));

    log('Initilization Complete');
});
