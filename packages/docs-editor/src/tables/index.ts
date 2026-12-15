/**
 * Tables: the handle that drags a whole table, the right edge that resizes it, the buttons that add a last row or
 * column, the row and column grips, the cell menu (right-click or the Menu key), the cell-selection bar, cell colours,
 * and the scrollbar held at the foot of the window for a wide, tall table.
 */
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { CellBar } from './CellBar.tsx';
import { CellContextMenu } from './CellContextMenu.tsx';
import { DockedScrollbar } from './DockedScrollbar.tsx';
import { TableControls } from './TableControls.tsx';
import { TableTip } from './TableTip.tsx';
import { tableDropPlugin } from './TableHandle.tsx';
import { tablePlugins } from './plugin.ts';
import './tables.css';
import { CustomFillPanel } from './CustomFill.tsx';

addEditorExtension({ plugins: tablePlugins });
addEditorExtension({ plugins: () => [tableDropPlugin()] });
fillSlot('layer', 'table-controls', TableControls, 20);
fillSlot('layer', 'table-cell-bar', CellBar, 21);
fillSlot('layer', 'table-context-menu', CellContextMenu, 22);
fillSlot('overlay', 'table-tip', TableTip, 40);
fillSlot('overlay', 'custom-fill', CustomFillPanel, 41);
fillSlot('float', 'table-dock', DockedScrollbar, 10);
