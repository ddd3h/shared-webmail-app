import Icon from '@/components/ui/Icon';

// The list is in the layout. This is what stands beside it while no mail is open (wide screens only).
export default function NoMailOpen() {
  return (
    <div className="hidden h-dvh place-items-center p-8 text-center split:grid">
      <div>
        <Icon name="mail" className="mx-auto h-8 w-8 text-edge" strokeWidth={1.3} />
        <p className="mt-3 text-sm text-ink-3">メールを選ぶと、ここに本文が出ます</p>
      </div>
    </div>
  );
}
