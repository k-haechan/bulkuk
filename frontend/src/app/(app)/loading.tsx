export default function AppSectionLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="화면을 불러오는 중"
      className="mx-auto flex w-full max-w-[960px] animate-pulse flex-col gap-5 pb-10"
    >
      <div className="space-y-2">
        <div className="h-3.5 w-28 rounded bg-[#292b27]" />
        <div className="h-7 w-44 rounded-lg bg-[#292b27]" />
      </div>

      <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-2">
            <div className="h-4 w-36 rounded bg-[#292b27]" />
            <div className="h-3 w-52 rounded bg-[#292b27]/80" />
          </div>
          <div className="h-9 w-24 rounded-[9px] bg-[#362c1c]" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="h-20 rounded-[12px] border border-border-line bg-bg-elevated" />
          <div className="h-20 rounded-[12px] border border-border-line bg-bg-elevated" />
        </div>
      </div>

      <div className="space-y-3 rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="h-4 w-32 rounded bg-[#292b27]" />
        <div className="h-14 rounded-[11px] bg-bg-elevated" />
        <div className="h-14 rounded-[11px] bg-bg-elevated" />
        <div className="h-14 rounded-[11px] bg-bg-elevated" />
      </div>
    </div>
  );
}
