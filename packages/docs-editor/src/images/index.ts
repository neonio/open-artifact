/** Pictures: pasting, dropping and picking them, the bar over a selected one, its alt text, size, crop and width, and the picture shown larger. */
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { setImagePicker } from '../insert/image.ts';
import { AltTextDialog } from './AltTextDialog.tsx';
import { ImageLayer } from './ImageLayer.tsx';
import { PictureView } from './PictureView.tsx';
import { imagePlugins } from './plugin.ts';
import { removedSaidPlugin } from './removed-said.ts';
import { addImageFiles } from './upload.ts';
import './images.css';

export { canAddImages, pickImage } from './upload.ts';

addEditorExtension({ plugins: imagePlugins });
addEditorExtension({ plugins: () => [removedSaidPlugin()] });
fillSlot('layer', 'images', ImageLayer, 30);
fillSlot('overlay', 'images-alt-text', AltTextDialog, 30);
fillSlot('overlay', 'images-view', PictureView, 31);
setImagePicker((files, view) => {
  addImageFiles(view, files, undefined, true);
});
