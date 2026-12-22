import { useEffect, useState } from "react";
import { PageHeader } from "@/app/ui";
import { DatabaseView } from "@/features/database/DatabaseView";
import { useDb } from "@/features/database/store";

/** Simple note keeping: a database of pages, each opening in the lightbox with its canvas. */
export function PagesPage() {
  const ensurePages = useDb((s) => s.ensurePages);
  const [dbId, setDbId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ensurePages()
      .then((db) => setDbId(db.id))
      .catch((e) => setError(String(e)));
  }, [ensurePages]);

  return (
    <div className="page wide">
      <PageHeader title="Pages" description="notes · gallery and table views" />
      {error && <p className="mono err">{error}</p>}
      {dbId && <DatabaseView databaseId={dbId} />}
    </div>
  );
}
