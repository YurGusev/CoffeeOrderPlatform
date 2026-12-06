import type { CatalogProductSummary } from "@coffee-platform/generated-client-v1";
import { Button, Icon } from "@coffee-platform/ui";
import type { ReactElement } from "react";
import {
  aromaLinkLabel,
  catalogAvailabilityLabels,
  catalogUnitLabels,
  detailPrice,
  grindSummary,
} from "./product-view.js";

export type ProductDetailsProps = Readonly<{
  mode: "full" | "inline";
  onAddToOrder: () => void;
  onOpenCard?: () => void;
  product: CatalogProductSummary;
}>;

export function ProductDetails({
  mode,
  onAddToOrder,
  onOpenCard,
  product,
}: ProductDetailsProps): ReactElement {
  const summary = grindSummary(product);
  const canAdd =
    product.availability === "Available" && product.mappingAvailable;
  return (
    <div className="product-detail">
      <section className="product-main">
        <div className="product-detail-head">
          <h3>Параметры варианта</h3>
          {mode === "inline" && onOpenCard ? (
            <Button onPress={onOpenCard} size="compact" variant="quiet">
              Карточка
            </Button>
          ) : null}
        </div>
        <dl className="product-facts">
          <div>
            <dt>Категория</dt>
            <dd>{product.categoryName ?? "Без категории"}</dd>
          </div>
          <div>
            <dt>Фасовка</dt>
            <dd>{catalogUnitLabels[product.unit]}</dd>
          </div>
          <div>
            <dt>Доступность</dt>
            <dd>{catalogAvailabilityLabels[product.availability]}</dd>
          </div>
          <div>
            <dt>Привязка AROMA</dt>
            <dd>{aromaLinkLabel(product)}</dd>
          </div>
          <div>
            <dt>Идентификатор</dt>
            <dd>
              {product.productRef} / {product.variantRef}
            </dd>
          </div>
        </dl>
        <div className="grind-head">
          <h4>
            Варианты помола
            <span className="grind-count-inline">{summary.count}</span>
          </h4>
          <span className="muted">Доступные варианты</span>
        </div>
        {product.grindOptions?.length ? (
          <ul aria-label="Доступные варианты помола" className="grind-grid">
            {product.grindOptions.map((option) => (
              <li key={option.sourceGrindKeyHash}>
                <span aria-hidden="true" className="grind-tick">
                  ✓
                </span>
                <span>{option.displayName}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Поставщик не передал варианты помола.</p>
        )}
      </section>
      <section className="product-pricing">
        <p className="product-pricing-caption">Ценообразование / демо</p>
        <dl className="product-pricing-facts">
          <div>
            <dt>Цена поставщика</dt>
            <dd className="money">
              {detailPrice(product, "supplierUnitMinor")}
            </dd>
          </div>
          <div>
            <dt>Цена продажи</dt>
            <dd className="money product-sale">
              {detailPrice(product, "saleUnitMinor")}
            </dd>
          </div>
        </dl>
        {canAdd ? (
          <Button
            onPress={onAddToOrder}
            startIcon={<Icon name="add" size={16} />}
            variant="primary"
          >
            Добавить в новый заказ
          </Button>
        ) : null}
      </section>
    </div>
  );
}
