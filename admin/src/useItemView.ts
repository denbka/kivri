import { useLayoutEffect, useRef, useState } from 'react';

// Keep the selected key and the user's filters in this tab. The URL can be
// shared without disclosing a setting key or a draft module selection.
export function useItemView() {
  const [selected, select] = useState('');
  const last = useRef('');
  const back = useRef<HTMLButtonElement>(null);
  const item = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const target = selected ? back.current : item.current;
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const close = () => select('');
  const itemProps = (key: string) => ({
    ref: last.current === key ? item : undefined,
    onClick: () => {
      last.current = key;
      select(key);
    },
  });
  return { selected, close, itemProps, backProps: { ref: back, onClick: close } };
}
