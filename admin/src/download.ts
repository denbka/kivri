export function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function downloadJSON(name: string, value: unknown) {
  download(name, new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }));
}
