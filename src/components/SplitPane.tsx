import { type ReactNode } from 'react';
import { Drawer } from './Dialog';
import { useMedia } from '../lib/useMedia';

export default function SplitPane(props: {
  list: ReactNode;
  detail: ReactNode | null;
  open: boolean;
  onClose: () => void;
  width?: number;
}) {
  const { list, detail, open, onClose } = props;
  const width = props.width ?? 420;
  const wide = useMedia('(min-width: 1024px)');
  const xwide = useMedia('(min-width: 1440px)');
  return (
    <>
      {wide
        ? <div className="ops-scroll flex-1 min-h-[440px] min-w-0 overflow-y-auto overflow-x-auto overscroll-contain flex flex-col gap-3.5 pr-1 -mr-1">{list}</div>
        : <div className="flex flex-col gap-3.5 min-w-0">{list}</div>}
      <Drawer open={open && !!detail} onClose={onClose} width={xwide ? width + 60 : width + 40}>{detail}</Drawer>
    </>
  );
}
