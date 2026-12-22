import { useEffect, useState } from "react";
import { PageHeader } from "@/app/ui";
import { DatabaseView } from "@/features/database/DatabaseView";
import { useDb } from "@/features/database/store";

export function ProjectsPage() {
  const ensureProjects = useDb((s) => s.ensureProjects);
  const [dbId, setDbId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ensureProjects()
      .then((db) => setDbId(db.id))
      .catch((e) => setError(String(e)));
  }, [ensureProjects]);

  return (
    <div className="page wide">
      <PageHeader title="Projects" description="all projects · table and gallery views" />
      {error && <p className="mono err">{error}</p>}
      {dbId && <DatabaseView databaseId={dbId} />}
    </div>
  );
}
