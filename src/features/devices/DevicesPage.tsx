import { PageHeader } from "@/app/ui";
import { DevicesPanel } from "./DevicesPanel";

/** Devices as a section of its own, for overlay mode (windowed mode uses a lightbox). */
export function DevicesPage() {
  return (
    <div className="page wide dash-page">
      <PageHeader title="Devices" description="PLC connections · tags · writes" />
      <DevicesPanel />
    </div>
  );
}
