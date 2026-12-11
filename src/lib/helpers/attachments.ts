// Files people drop, paste or pick into the chat. Read in the browser:
// text files are attached whole; images are shrunk to keep messages small.

export type Attachment =
  | {kind: 'text'; name: string; content: string}
  | {kind: 'image'; name: string; dataUrl: string};

const TEXT_EXT = /\.(md|markdown|txt|text|csv|tsv|json|jsonl|xml|yml|yaml|toml|ini|env|log|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|vue|svelte|py|rb|php|java|kt|go|rs|c|h|cpp|hpp|cs|swift|sql|sh|bat|ps1|svg)$/i;
const IMAGE_TYPES = /^image\/(png|jpe?g|webp|gif)$/;
export const MAX_TEXT = 200_000;      // characters per text file
const MAX_IMAGE_BYTES = 10_000_000;   // before shrinking
const MAX_SIDE = 1280;                // longest side after shrinking

const safeName = (name: string) => (name.split(/[\\/]/).pop() || 'file').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'file';

async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(Error('Could not read the image.')); i.src = url; });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = Object.assign(document.createElement('canvas'), {width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale)});
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    // PNG keeps screenshots crisp; photos become JPEG to stay small.
    const png = file.type === 'image/png' && canvas.width * canvas.height < 900_000;
    return canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

export async function readAttachment(file: File): Promise<Attachment> {
  const name = safeName(file.name || (file.type.startsWith('image/') ? 'pasted-image.png' : 'file.txt'));
  if (IMAGE_TYPES.test(file.type)) {
    if (file.size > MAX_IMAGE_BYTES) throw Error(`${name} is larger than 10 MB.`);
    return {kind: 'image', name, dataUrl: await shrink(file)};
  }
  if (TEXT_EXT.test(name) || file.type.startsWith('text/') || file.type === 'application/json') {
    const content = await file.text();
    if (content.length > MAX_TEXT) throw Error(`${name} is too long (over ${MAX_TEXT.toLocaleString()} characters).`);
    if (content.includes('\u0000')) throw Error(`${name} looks like a binary file, not text.`);
    return {kind: 'text', name, content};
  }
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : 'this file type';
  throw Error(`Can't read .${ext} files yet. For PDFs or Word documents, paste the text or save it as .txt or .md.`);
}

// Images travel in the message as Markdown image tokens with a data: URL.
export const imageToken = (a: {name: string; dataUrl: string}) => `![${a.name.replace(/[[\]]/g, '')}](${a.dataUrl})`;
export const IMAGE_TOKEN = /!\[([^\]\n]*)\]\((data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)\)/g;
