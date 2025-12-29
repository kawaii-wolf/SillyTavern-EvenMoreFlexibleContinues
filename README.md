# Even More Flexible Continues

Even More flexibility for continues.
* Didn't like the last continue, click "↻" Regen or "↺" Undo to do it over again.
* Decide you liked it better on a previous continue, or several continues ago? Browse your "▤" History or "⥱" Redo previous continues from a list.

A rewrite based on LenAnderson's Even More Flexible Continues ( https://github.com/LenAnderson/SillyTavern-MoreFlexibleContinues/ )


## Installation

Use ST's inbuilt extension installer with this URL:
https://github.com/kawaii-wolf/SillyTavern-EvenMoreFlexibleContinues


## Usage

| Icon | Effect |
| - |:-|
| → | Continue
| ↺ | Undo last continue.
| ↻ | Regenerate last continue.
| ⥱ | Redo an earlier regen from a list of continues for this branch.
| ▤ | History of all continues for this message.

Slash Commands available are prefixed with /emfc-, ex: /emfc-undo

## Requirements

- Tested on: SillyTavern 1.15 Stable Branch

# Changelog

## 3.1.8
- Editing messages saves the new message as new continues, preserving the pre-edited messages.
- Added option to hide built-in Continue button if the last message was a user message.

## 3.1.7
- Added stop on regen feature. If set > 0, hitting regen will stop, wait for this amount of time (in ms) and regen as normal. This prevents needing to hit STOP then Regen when a continue goes awry.

## 3.1.6
- Changed top/bottom checkboxes to dropdowns to allow for Top/Bottom/Both/None orientation of all buttons
- Added back the Continue → buttons
- Patched Regen to not Undo before Continuing if the last continue did not generate any new text
- Extra check to hover to exit in the event of badly formed continues metadata
- Added a changelog!
