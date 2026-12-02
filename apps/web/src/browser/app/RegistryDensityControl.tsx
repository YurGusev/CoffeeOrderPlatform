import type { ReactElement } from "react";

export type RegistryDensity = "standard" | "tight";

export function RegistryDensityControl({
  density,
  onChange,
}: Readonly<{
  density: RegistryDensity;
  onChange: (density: RegistryDensity) => void;
}>): ReactElement {
  return (
    <div
      aria-label="Плотность реестров"
      className="registry-density-control"
      role="group"
    >
      <button
        aria-pressed={density === "standard"}
        className={density === "standard" ? "is-active" : undefined}
        onClick={() => onChange("standard")}
        type="button"
      >
        Обычная
      </button>
      <button
        aria-pressed={density === "tight"}
        className={density === "tight" ? "is-active" : undefined}
        onClick={() => onChange("tight")}
        type="button"
      >
        Плотная
      </button>
    </div>
  );
}
