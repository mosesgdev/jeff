# Notice: AGPL-3.0 code in mac/

The native Mac launcher in `mac/` contains code adapted from **Tinycast**
(https://github.com/abue-ammar/tinycast), Copyright (c) the Tinycast contributors, licensed under the
**GNU Affero General Public License v3.0** (https://www.gnu.org/licenses/agpl-3.0.html).

Because of that, the contents of `mac/` as a whole are distributed under the AGPL-3.0, not under the MIT license
that covers the rest of this repository (`LICENSE`). Everything outside `mac/` is unaffected. The shared Swift files
the launcher compiles from `ios/Jeff/` stay MIT and contain no Tinycast code.

Files with adapted code (each names its source in its header):

| File | Tinycast source |
| --- | --- |
| `JeffLauncher/Platform/HotKeyCenter.swift` | `Tinycast/Features/HotKeys/Service/HotKeyCenter.swift` |
| `JeffLauncher/Clipboard/ClipboardCapture.swift` | `Tinycast/Features/Clipboard/Service/ClipboardManager.swift` (sensitive types, own-write marker, poll) |
| `JeffLauncher/Clipboard/ClipboardStore.swift` | `Tinycast/Features/Clipboard/Model/ClipboardStore.swift` (shape: SQLite rows, image files, move-to-top) |
| `JeffLauncher/Platform/System.swift` | `Tinycast/Features/WindowManagement/Service/AXWindowAccess.swift` (raising a window) |
| `JeffLauncher/Panel/PanelController.swift` | `Tinycast/Palette/PalettePanel.swift` (non-activating panel setup) |
| `JeffLauncher/Calc/Calc.swift` | `Tinycast/Features/Calculator/Model/` (pipeline and percent semantics: CalcTokenizer, CalcExpressionParser, CalcPercent, CalcUnits, CalcCurrency) |
| `JeffLauncher/Model/PanelState.swift` | `Tinycast/Palette/PaletteEscapeAction.swift` (the Escape ladder) |

Only what the launcher needs was taken: no Raycast extension runtime, no AI provider code.
The full source of the launcher is this directory; build it with `scripts/make-mac.sh`.
