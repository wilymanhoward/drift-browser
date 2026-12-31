import { chatPrefix, chatCommand, resolveInput } from '../shared/navigation';
import { MAX_LENS_IMAGE, lensURL } from '../shared/lens';
import './newtab.css';

const LENS_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
];
const search = document.getElementById('search') as HTMLFormElement;
const query = document.getElementById('query') as HTMLInputElement;
const error = document.getElementById('error')!;
const placeholder = query.placeholder;
const field = query.parentElement!;
const mirror = field.querySelector('.query-mirror')!;
// Held in this page only; posted to Google Lens on Enter, never on paste.
let image: File | null = null;

function setImage(file: File | null, preview = '') {
  image = file;
  search.querySelector('.attachments')?.remove();
  search.classList.toggle('has-image', Boolean(file));
  query.placeholder = file ? 'Add words to your image search' : placeholder;
  paint();
  if (!file) return;
  const card = document.createElement('div');
  card.className = 'attachments';
  card.innerHTML =
    '<span class="attachment"><img alt="Pasted image"><button type="button" aria-label="Remove image" title="Remove image">×</button></span>';
  card.querySelector('img')!.src = preview;
  card.querySelector('button')!.addEventListener('click', () => {
    setImage(null);
    query.focus();
  });
  search.prepend(card);
}

// Highlight the command token, including when an image is attached.
function paint() {
  const length = chatPrefix(query.value);
  field.classList.toggle('chat', length > 0);
  field.classList.toggle(
    'gpt',
    length > 0 && /gpt/i.test(query.value.slice(0, length)),
  );
  if (!length) return mirror.replaceChildren();
  const mark = document.createElement('mark');
  mark.textContent = query.value.slice(0, length);
  mirror.replaceChildren(mark, query.value.slice(length));
  mirror.scrollLeft = query.scrollLeft;
}
for (const type of ['input', 'select', 'scroll', 'keyup'])
  query.addEventListener(type, paint);

query.addEventListener('paste', (event) => {
  // Text pastes as before; only a clipboard holding just an image becomes
  // the preview.
  const data = event.clipboardData!;
  const file = [...data.files].find((f) => f.type.startsWith('image/'));
  if (!file || data.getData('text/plain')) return;
  event.preventDefault();
  error.textContent = '';
  if (!LENS_TYPES.includes(file.type)) {
    error.textContent = 'Google Lens takes PNG, JPEG, GIF, WebP or BMP images.';
    return;
  }
  if (file.size > MAX_LENS_IMAGE) {
    error.textContent = 'That image is larger than 20 MB.';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => setImage(file, reader.result as string);
  reader.readAsDataURL(file);
});
query.addEventListener('keydown', (event) => {
  if (event.key === 'Backspace' && image && !query.value) setImage(null);
});

search.addEventListener('submit', (event) => {
  event.preventDefault();
  error.textContent = '';
  if (image) {
    // With "/claude or /gpt", the image goes to Drift, which opens the selected chat and
    // sends both; otherwise a plain multipart form post, as
    // lens.google.com's own upload form does.
    const chat = chatCommand(query.value) !== null;
    const upload = document.createElement('form');
    upload.method = 'post';
    upload.enctype = 'multipart/form-data';
    upload.action = chat ? 'drift://newtab/chat' : lensURL(query.value);
    if (chat)
      for (const [name, value] of [
        ['q', query.value],
        ['token', document.documentElement.dataset.token ?? ''],
      ]) {
        const input = document.createElement('input');
        input.name = name;
        input.value = value;
        upload.append(input);
      }
    upload.style.display = 'none';
    const field = document.createElement('input');
    field.type = 'file';
    field.name = 'encoded_image';
    const files = new DataTransfer();
    files.items.add(image);
    field.files = files.files;
    upload.append(field);
    document.body.append(upload);
    upload.submit();
    return;
  }
  try {
    // "/claude or /gpt <prompt>" goes through Drift, which opens the selected chat and
    // sends it, as the command bar does.
    window.location.assign(
      chatCommand(query.value)
        ? `drift://newtab/?chat=${encodeURIComponent(query.value)}`
        : resolveInput(query.value, document.documentElement.dataset.search),
    );
  } catch {
    error.textContent = 'Enter a valid address or search term.';
  }
});
