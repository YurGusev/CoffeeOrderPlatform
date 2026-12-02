import { useEffect, useState, type ReactElement } from "react";
import { Alert, Badge, Button, Dialog } from "@coffee-platform/ui";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  dismissRecoveryDiscardedWarning,
  hasRecoveryDiscardedWarning,
  readPendingIntents,
} from "../api/idempotency.js";
import { ProblemAlert } from "../api/problem.js";
import { useLogout } from "../api/remote.js";
import { PendingRecovery } from "./PendingRecovery.js";
import { RealtimeFallback, RealtimeIndicator } from "./OrderRealtime.js";
import {
  RegistryDensityControl,
  type RegistryDensity,
} from "./RegistryDensityControl.js";
import { useSession } from "./session.js";

const densityStorageKey = "coffee-platform.registry-density";

const links = [
  { icon: "users", label: "Клиенты", to: "/app/customers" },
  { icon: "box", label: "Товары", to: "/app/catalog" },
  { icon: "orders", label: "Заказы", to: "/app/orders" },
  { icon: "plus", label: "Новый заказ", to: "/app/orders/new" },
] as const;

type ShellIconName = (typeof links)[number]["icon"] | "logo" | "search";

function ShellIcon({ name }: Readonly<{ name: ShellIconName }>): ReactElement {
  const paths: Readonly<Record<ShellIconName, ReactElement>> = {
    box: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="M3 8v9l9 5 9-5V8m-9 5v9M7.5 5.5l9 5" />
      </>
    ),
    logo: (
      <>
        <path d="M4 13c0-5 4-9 10-9 4 0 6 3 6 6 0 6-5 10-10 10-4 0-6-3-6-7Z" />
        <path d="M7 17c0-4 8-4 10-10" />
      </>
    ),
    orders: (
      <>
        <rect height="16" rx="2" width="14" x="5" y="4" />
        <path d="M9 8h6m-6 4h6m-6 4h4" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4 4" />
      </>
    ),
    users: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      className="shell-icon"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
      width="18"
    >
      {paths[name]}
    </svg>
  );
}

function isLinkActive(pathname: string, to: string): boolean {
  if (to === "/app/orders")
    return (
      pathname === to ||
      (pathname.startsWith(`${to}/`) && pathname !== "/app/orders/new")
    );
  return pathname === to;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function safeSessionStorage(): Storage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

function readRegistryDensity(): RegistryDensity {
  try {
    return safeSessionStorage()?.getItem(densityStorageKey) === "tight"
      ? "tight"
      : "standard";
  } catch {
    return "standard";
  }
}

function persistRegistryDensity(density: RegistryDensity): void {
  try {
    safeSessionStorage()?.setItem(densityStorageKey, density);
  } catch {
    // Session persistence is best effort when storage is blocked.
  }
}

export function AppShell(): ReactElement {
  const session = useSession();
  const location = useLocation();
  const logout = useLogout();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [density, setDensity] = useState<RegistryDensity>(readRegistryDensity);
  const [recoveryDiscarded, setRecoveryDiscarded] = useState(
    hasRecoveryDiscardedWarning,
  );
  const pending = readPendingIntents();

  const focusRouteSearch = (): boolean => {
    const searchField = document.querySelector<HTMLInputElement>(
      '#route-content [data-registry-search="true"] input:not([type="hidden"]):not(:disabled)',
    );
    if (!searchField || searchField.getClientRects().length === 0) return false;
    searchField.focus();
    return true;
  };

  useEffect(() => {
    persistRegistryDensity(density);
  }, [density]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent): void => {
      if (
        event.key.toLowerCase() !== "k" ||
        (!event.ctrlKey && !event.metaKey) ||
        isEditableTarget(event.target)
      )
        return;
      if (focusRouteSearch()) event.preventDefault();
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <main className="operator-shell" data-density={density} id="workspace">
      <div aria-hidden="true" className="aurora-ambient" />
      <a className="skip-link" href="#route-content">
        К основному содержимому
      </a>
      <header className="app-header">
        <Link
          aria-label="CoffeeOrderPlatform — клиенты"
          className="brand"
          to="/app/customers"
        >
          <span aria-hidden="true" className="brand-mark">
            <ShellIcon name="logo" />
          </span>
          <span className="brand-copy">
            <strong>
              coffee<span>.</span>order
            </strong>
            <small>OPERATIONS STUDIO</small>
          </span>
        </Link>
        <nav aria-label="Основная навигация" className="app-navigation">
          {links.map((link) => {
            const active = isLinkActive(location.pathname, link.to);
            return (
              <Link
                aria-current={active ? "page" : undefined}
                className={`app-navigation-link${active ? " is-active" : ""}${link.to === "/app/orders/new" ? " is-primary" : ""}`}
                key={link.to}
                to={link.to}
              >
                <ShellIcon name={link.icon} />
                <span>{link.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="header-actions">
          <span className="environment-status">
            <span aria-hidden="true" className="status-dot" />
            Рабочая среда
          </span>
          <RealtimeIndicator />
          <Badge className="session-badge" tone="success">
            СЕССИЯ АКТИВНА
          </Badge>
          <button
            aria-label="Поиск по разделу (Ctrl K)"
            className="header-search"
            onClick={focusRouteSearch}
            type="button"
          >
            <ShellIcon name="search" />
            <kbd>Ctrl K</kbd>
          </button>
          <span className="profile-chip" title={session.actorRef}>
            <span aria-hidden="true" className="profile-avatar">
              ОП
            </span>
            <small>{session.actorRef}</small>
          </span>
          <Button
            onPress={() => setLogoutOpen(true)}
            size="compact"
            variant="quiet"
          >
            Выйти
          </Button>
        </div>
      </header>
      <div className="workspace-content">
        <div className="shell-controls">
          <RegistryDensityControl density={density} onChange={setDensity} />
        </div>
        {recoveryDiscarded ? (
          <Alert
            title="Восстановление прежней сессии недоступно"
            tone="warning"
          >
            <p>
              Локальные метаданные незавершённых команд другого оператора
              удалены. Не повторяйте действие без проверки результата у
              владельца данных.
            </p>
            <Button
              onPress={() => {
                dismissRecoveryDiscardedWarning();
                setRecoveryDiscarded(false);
              }}
              size="compact"
              variant="quiet"
            >
              Понятно
            </Button>
          </Alert>
        ) : null}
        <RealtimeFallback />
        <PendingRecovery />
        {logout.isError ? <ProblemAlert error={logout.error} /> : null}
        <div className="route-content" id="route-content" tabIndex={-1}>
          <Outlet />
        </div>
        <footer className="workspace-footer">
          <span>Данные подтверждаются сервером</span>
          <span>Команды защищены от повторной отправки</span>
        </footer>
      </div>
      <Dialog
        description={
          pending.corrupt || pending.items.length > 0
            ? "После выхода локальные данные восстановления незавершённых команд будут удалены. Сначала проверьте их результат или продолжите выход осознанно."
            : "Текущая серверная сессия будет завершена, а приватные данные — очищены из браузера."
        }
        footer={
          <>
            <Button onPress={() => setLogoutOpen(false)} variant="quiet">
              Отмена
            </Button>
            <Button
              isPending={logout.isPending}
              onPress={() => logout.mutate()}
              variant="danger"
            >
              Завершить сессию
            </Button>
          </>
        }
        isOpen={logoutOpen}
        onOpenChange={setLogoutOpen}
        title="Выйти из операторской платформы?"
      >
        {pending.corrupt || pending.items.length > 0 ? (
          <Alert title="Есть незавершённые команды" tone="warning">
            Их неизвестный результат не переносится в следующую сессию.
          </Alert>
        ) : (
          <p>
            Для продолжения работы потребуется снова войти через защищённый
            контур.
          </p>
        )}
      </Dialog>
    </main>
  );
}
