const form = document.querySelector('form')!;
const intro = document.querySelector<HTMLElement>('#intro')!;
const guide = document.querySelector<HTMLElement>('#guide')!;
const action = form.querySelector<HTMLInputElement>('[name=action]')!;
function next(skip: boolean) {
  action.value = skip ? 'skip' : 'save';
  intro.hidden = true;
  guide.hidden = false;
  guide.querySelector('h2')!.focus();
}
form.addEventListener('submit', (event) => {
  if (!guide.hidden) return;
  event.preventDefault();
  next(false);
});
form.querySelector('.skip')!.addEventListener('click', () => next(true));
form.querySelector('.back')!.addEventListener('click', () => {
  guide.hidden = true;
  intro.hidden = false;
  form.querySelector<HTMLInputElement>('#name')!.focus();
});
export {};
