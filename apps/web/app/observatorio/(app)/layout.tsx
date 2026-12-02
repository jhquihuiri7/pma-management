import SidebarObservatorio from "@/components/layout/SidebarObservatorio";

export default function ObservatorioLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <SidebarObservatorio />
      <div className="ml-64 min-h-screen">
        <main className="p-8">{children}</main>
      </div>
    </div>
  );
}
