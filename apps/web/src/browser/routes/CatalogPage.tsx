import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { CatalogOrderModePage } from "./CatalogOrderModePage.js";
import { CatalogRegistryPage } from "./CatalogRegistryPage.js";

export function CatalogPage(): ReactElement {
  const [params] = useSearchParams();
  if (params.has("orderRef")) return <CatalogOrderModePage />;
  return <CatalogRegistryPage />;
}
