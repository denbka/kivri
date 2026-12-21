/** Keep the snippet selectable on HTTP and when the browser denies clipboard access. */
export function bindCodeCopy(panel: HTMLElement, labels: DOMStringMap) {
  const button = panel.querySelector('button')!;
  const label = button.querySelector('span')!;
  const code = panel.querySelector('code')!;
  const status = panel.querySelector<HTMLElement>('[role=status]')!;
  let timer: number;

  function reset() {
    button.classList.remove('copied');
    label.textContent = labels.copy!;
  }

  button.addEventListener('click', async () => {
    window.clearTimeout(timer);
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(code.textContent!);
      button.classList.add('copied');
      label.textContent = labels.copied!;
      timer = window.setTimeout(reset, 2200);
    } catch {
      reset();
      window.getSelection()?.selectAllChildren(code);
      status.textContent = labels.manual!;
    }
  });
  button.hidden = false;
}
