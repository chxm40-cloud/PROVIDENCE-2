import { useEffect, useState } from "react";
import { PageHeader } from "@/app/ui";
import { DatabaseView } from "@/features/database/DatabaseView";
import { useDb } from "@/features/database/store";

/**
 * Component library: one page per part, with its manufacturer, part number, vendor link,
 * price, stock and datasheets. Each part opens in the lightbox with its own canvas for
 * notes, and can be pulled into a project's BOM (Projects → BOM → Add from library).
 */
export function LibraryPage() {
  const ensureComponents = useDb((s) => s.ensureComponents);
  const [dbId, setDbId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ensureComponents()
      .then((db) => setDbId(db.id))
      .catch((e) => setError(String(e)));
  }, [ensureComponents]);

  return (
    <div className="page wide">
      <PageHeader title="Library" description="components · datasheets · vendors · prices" />
      {error && <p className="mono err">{error}</p>}
      {dbId && <DatabaseView databaseId={dbId} />}
    </div>
  );
}
