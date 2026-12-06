import { Button, Loading } from "@coffee-platform/ui";
import type { ReactElement } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ApiError } from "../api/client.js";
import { ProblemAlert } from "../api/problem.js";
import { useCatalogProductRow } from "../api/remote.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";
import { ProductDetails } from "../features/aurora/ProductDetails.js";
import { catalogUnitLabels } from "../features/aurora/product-view.js";

function querySuffix(params: URLSearchParams): string {
  const next = new URLSearchParams();
  const q = params.get("q");
  const family = params.get("family");
  if (q) next.set("q", q);
  if (family) next.set("family", family);
  const value = next.toString();
  return value ? `?${value}` : "";
}

export function ProductCardPage(): ReactElement {
  const session = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { productRef = "", variantRef = "" } = useParams();
  const row = useCatalogProductRow(session.actorRef, productRef, variantRef);
  const product = row.data;
  const suffix = querySuffix(params);

  return (
    <>
      <Link className="catalog-back" to={`/app/catalog${suffix}`}>
        Вернуться к списку
      </Link>
      {row.isPending ? (
        <Loading label="Загружаем карточку" />
      ) : row.isError ? (
        <ProblemAlert
          error={row.error}
          {...(!(row.error instanceof ApiError) ||
          row.error.problem.status !== 403
            ? { onRefresh: () => void row.refetch() }
            : {})}
        />
      ) : product ? (
        <>
          <PageHeader
            description={`${product.categoryName ?? "Без категории"} · ${catalogUnitLabels[product.unit]}`}
            eyebrow={`Карточка / ${product.productRef}`}
          >
            {product.displayName}
          </PageHeader>
          <div className="catalog-canvas">
            <div className="catalog-detail-wrap">
              <ProductDetails
                mode="full"
                onAddToOrder={() =>
                  navigate(
                    `/app/orders/new?productRef=${product.productRef}&variantRef=${product.variantRef}`,
                    { state: { selectedProduct: product } },
                  )
                }
                product={product}
              />
            </div>
          </div>
        </>
      ) : (
        <section className="catalog-empty">
          <h2>Карточка недоступна</h2>
          <p>Товар не найден в текущем снимке каталога.</p>
          <Button
            onPress={() => void navigate(`/app/catalog${suffix}`)}
            variant="secondary"
          >
            Вернуться к списку
          </Button>
        </section>
      )}
    </>
  );
}
