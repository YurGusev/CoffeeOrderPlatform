import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  Alert,
  Button,
  Dialog,
  Empty,
  Field,
  Icon,
  Loading,
} from "@coffee-platform/ui";
import { useNavigate, useSearchParams } from "react-router-dom";
import type {
  CustomerCreateRequest,
  CustomerSummary,
} from "@coffee-platform/generated-client-v1";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client.js";
import {
  ProblemAlert,
  problemConflictMessage,
  problemFieldError,
} from "../api/problem.js";
import {
  formatCustomerTotals,
  formatPrivatePhone,
  formatRegistryDate,
} from "../api/format.js";
import {
  useCreateCustomer,
  useCustomerHistory,
  useCustomerSearch,
  useCustomerStats,
} from "../api/remote.js";
import {
  CustomerDetails,
  customerInitials,
} from "../features/aurora/CustomerDetails.js";
import { PageHeader } from "../app/PageHeader.js";
import { useSession } from "../app/session.js";

function detailRowId(customerRef: string): string {
  return `customer-detail-${customerRef.replace(/[^A-Za-z0-9_-]/gu, "")}`;
}

export function CustomersPage(): ReactElement {
  const session = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const rawQuery = params.get("q") ?? "";
  const query = rawQuery.trim().slice(0, 200);
  const cursor = params.get("cursor") ?? undefined;
  const [draftQuery, setDraftQuery] = useState(query);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState({ displayName: "", email: "", phone: "" });
  const [formError, setFormError] = useState<string>();
  const [expandedCustomerRef, setExpandedCustomerRef] = useState<string>();
  const [fullCard, setFullCard] = useState<CustomerSummary>();
  const displayNameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const newCustomerButtonRef = useRef<HTMLButtonElement>(null);
  // Без запроса (или при неполных 2 символах) показываем список всех клиентов.
  const searchQuery = query.length >= 2 ? query : "";
  // Подсказка привязана к набранному значению, а не к URL: одиночный символ
  // не уходит в URL до набора второго.
  const shortQueryHint = draftQuery.trim().length === 1;
  const customers = useCustomerSearch(session.actorRef, searchQuery, cursor);
  const createCustomer = useCreateCustomer(session.actorRef);
  const items = customers.data?.items ?? [];
  const stats = useCustomerStats(
    session.actorRef,
    items.map((customer) => customer.customerRef),
  );
  const statsByRef = new Map(
    (stats.data?.items ?? []).map((item) => [item.customerRef, item]),
  );
  const history = useCustomerHistory(
    session.actorRef,
    fullCard?.customerRef ?? expandedCustomerRef ?? "",
  );
  const historyState = history.isError
    ? "error"
    : history.data === undefined
      ? "pending"
      : "ready";
  const customerAccessDenied =
    customers.error instanceof ApiError &&
    customers.error.problem.status === 403;
  const conflict = problemConflictMessage(createCustomer.error);
  const displayNameError =
    problemFieldError(createCustomer.error, "displayName") ??
    (formError && !form.displayName.trim() ? "Укажите имя." : undefined);
  const phoneError =
    problemFieldError(createCustomer.error, "phone") ??
    (conflict?.field === "phone" ? conflict.message : undefined) ??
    (formError && !form.phone.trim() && !form.email.trim()
      ? "Укажите телефон или email."
      : undefined);
  const emailError =
    problemFieldError(createCustomer.error, "email") ??
    (conflict?.field === "email" ? conflict.message : undefined);
  const customerFormDirty = Object.values(form).some(
    (value) => value.length > 0,
  );

  const closeCustomerDialog = (force = false): void => {
    if (createCustomer.isPending && !force) return;
    setDialogOpen(false);
    setForm({ displayName: "", email: "", phone: "" });
    setFormError(undefined);
    createCustomer.reset();
  };

  useEffect(() => {
    if (!createCustomer.isError) return;
    const target = displayNameError
      ? displayNameRef.current
      : phoneError
        ? phoneRef.current
        : emailError
          ? emailRef.current
          : undefined;
    target?.focus();
  }, [createCustomer.isError, displayNameError, emailError, phoneError]);

  useEffect(() => {
    setDraftQuery(query);
  }, [query]);

  useEffect(() => {
    setExpandedCustomerRef(undefined);
  }, [searchQuery, cursor]);

  useEffect(() => {
    if (rawQuery === query) return;
    const next = new URLSearchParams(params);
    if (query) next.set("q", query);
    else next.delete("q");
    next.delete("cursor");
    setParams(next, { replace: true });
  }, [params, query, rawQuery, setParams]);

  useEffect(() => {
    const normalized = draftQuery.trim();
    if (
      normalized === query ||
      (normalized.length > 0 && normalized.length < 2)
    )
      return;
    const timer = window.setTimeout(
      () => setParams(normalized ? { q: normalized } : {}),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [draftQuery, query, setParams]);

  const toggleCustomer = (customerRef: string): void => {
    setExpandedCustomerRef((current) =>
      current === customerRef ? undefined : customerRef,
    );
  };

  const startOrder = (customer: CustomerSummary): void => {
    void navigate(
      `/app/orders/new?customerRef=${encodeURIComponent(customer.customerRef)}`,
      {
        state: {
          customerRef: customer.customerRef,
          customerName: customer.displayName,
        },
      },
    );
  };

  const submitCustomer = (): void => {
    const displayName = form.displayName.trim();
    const phone = form.phone.trim();
    const email = form.email.trim();
    if (!displayName || (!phone && !email)) {
      setFormError("Укажите имя и хотя бы телефон или email.");
      return;
    }
    setFormError(undefined);
    const body: CustomerCreateRequest = phone
      ? { displayName, phone, ...(email ? { email } : {}) }
      : { displayName, email };
    createCustomer.mutate(body, {
      onSuccess: (customer) => {
        closeCustomerDialog(true);
        void queryClient.invalidateQueries({ queryKey: ["customers"] });
        setExpandedCustomerRef(undefined);
        setFullCard(customer);
      },
    });
  };

  if (fullCard) {
    const fullCardStats = statsByRef.get(fullCard.customerRef);
    return (
      <div className="customers-page">
        <button
          className="customers-back"
          onClick={() => setFullCard(undefined)}
          type="button"
        >
          ← Вернуться к списку
        </button>
        <PageHeader
          description={`Клиент / ${fullCard.customerRef}`}
          eyebrow={`Карточка / ${fullCard.customerRef}`}
        >
          {fullCard.displayName}
        </PageHeader>
        <section className="surface customers-canvas customers-detail-canvas">
          <CustomerDetails
            customer={fullCard}
            history={history.data?.items}
            historyState={historyState}
            onNewOrder={() => startOrder(fullCard)}
            onRetryHistory={() => void history.refetch()}
            stats={fullCardStats}
            variant="full"
          />
        </section>
      </div>
    );
  }

  const nextCursor = customers.data?.nextCursor;
  return (
    <div className="customers-page">
      <PageHeader
        action={
          <Button
            onPress={() => setDialogOpen(true)}
            ref={newCustomerButtonRef}
            startIcon={<Icon name="add" size={14} />}
            variant="primary"
          >
            Новый клиент
          </Button>
        }
        description="Контакты, история и новый заказ без лишних переходов."
        eyebrow="Контакты / 01"
      >
        Клиенты
      </PageHeader>
      <section className="surface customers-canvas">
        <div className="customers-toolbar">
          <div className="customers-search" data-registry-search="true">
            <Icon name="search" size={14} />
            <input
              aria-label="Поиск клиента"
              maxLength={200}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder="Имя, телефон или email"
              value={draftQuery}
            />
            <span aria-hidden="true" className="customers-search-key">
              Ctrl K
            </span>
          </div>
        </div>
        {shortQueryHint ? (
          <div className="customers-status">
            <Alert title="Введите не менее двух символов" tone="warning">
              Показываем общий список клиентов.
            </Alert>
          </div>
        ) : null}
        {customers.isPending ? <Loading label="Ищем клиентов" /> : null}
        {customers.isError ? (
          <div className="customers-status">
            <ProblemAlert
              error={customers.error}
              {...(customerAccessDenied
                ? {}
                : { onRefresh: () => void customers.refetch() })}
            />
          </div>
        ) : null}
        {stats.isError && !customerAccessDenied ? (
          <div className="customers-status">
            <div className="customers-inline-error" role="alert">
              <p>Сводные данные по заказам временно недоступны.</p>
              <Button onPress={() => void stats.refetch()} variant="quiet">
                Повторить
              </Button>
            </div>
          </div>
        ) : null}
        {!customerAccessDenied ? (
          <div className="customers-table-scroll">
            <table
              aria-label="Реестр клиентов"
              className="entity-registry"
              role="treegrid"
            >
              <thead>
                <tr>
                  <th scope="col">Клиент</th>
                  <th scope="col">Телефон</th>
                  <th scope="col">Email</th>
                  <th className="right" scope="col">
                    Заказы
                  </th>
                  <th className="right" scope="col">
                    Сумма заказов
                  </th>
                  <th scope="col">Последний заказ</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {items.map((customer) => {
                  const expanded = expandedCustomerRef === customer.customerRef;
                  const customerStats = statsByRef.get(customer.customerRef);
                  const cardId = detailRowId(customer.customerRef);
                  return (
                    <Fragment key={customer.customerRef}>
                      <tr
                        aria-controls={cardId}
                        aria-expanded={expanded}
                        className={`click${expanded ? " selected" : ""}`}
                        onClick={() => toggleCustomer(customer.customerRef)}
                        onKeyDown={(event) => {
                          if (event.target !== event.currentTarget) return;
                          if (event.key !== "Enter" && event.key !== " ")
                            return;
                          event.preventDefault();
                          toggleCustomer(customer.customerRef);
                        }}
                        tabIndex={0}
                      >
                        <td>
                          <div className="who">
                            <span aria-hidden="true" className="avatar">
                              {customerInitials(customer.displayName)}
                            </span>
                            <div>
                              <h2 className="name">{customer.displayName}</h2>
                              <span className="sub">
                                {customer.customerRef}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td>
                          {customer.phone
                            ? formatPrivatePhone(customer.phone)
                            : "—"}
                        </td>
                        <td>{customer.email ?? "—"}</td>
                        <td className="right money">
                          {customerStats
                            ? String(customerStats.orderCount)
                            : "—"}
                        </td>
                        <td className="right money">
                          {customerStats
                            ? formatCustomerTotals(customerStats.orderTotals)
                            : "—"}
                        </td>
                        <td>
                          {customerStats
                            ? formatRegistryDate(customerStats.lastOrderAt)
                            : "—"}
                        </td>
                        <td>
                          <span
                            aria-hidden="true"
                            className={`disclosure${expanded ? " open" : ""}`}
                          >
                            <Icon name="chevron" size={14} />
                          </span>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="customers-detail-row" id={cardId}>
                          <td colSpan={7}>
                            <div className="inline-detail">
                              <CustomerDetails
                                customer={customer}
                                history={history.data?.items}
                                historyState={historyState}
                                onNewOrder={() => startOrder(customer)}
                                onOpenCard={() => setFullCard(customer)}
                                onRetryHistory={() => void history.refetch()}
                                stats={customerStats}
                                variant="inline"
                              />
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {customers.isSuccess &&
                !customerAccessDenied &&
                items.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <Empty
                        description="Измените запрос или создайте клиента."
                        title="Клиенты не найдены"
                      />
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
        {!customerAccessDenied && nextCursor ? (
          <div className="customers-pagination">
            <Button
              onPress={() => {
                const next = new URLSearchParams(params);
                next.set("cursor", nextCursor);
                setParams(next);
              }}
              variant="quiet"
            >
              Следующая страница
            </Button>
          </div>
        ) : null}
        <div className="customers-foot">
          <span>{items.length} клиентов · демоданные</span>
          <span>Все изменения локальные</span>
        </div>
      </section>

      <Dialog
        description="Контактные данные валидирует Customer owner. Поля формы сохраняются при серверной ошибке."
        footer={
          <>
            <Button onPress={() => closeCustomerDialog()} variant="quiet">
              Отмена
            </Button>
            <Button
              isPending={createCustomer.isPending}
              onPress={submitCustomer}
            >
              Создать
            </Button>
          </>
        }
        initialFocusRef={displayNameRef}
        isKeyboardDismissDisabled={
          createCustomer.isPending || customerFormDirty
        }
        isOpen={dialogOpen}
        onOpenChange={(open) => {
          if (open) setDialogOpen(true);
          else if (!createCustomer.isPending && !customerFormDirty)
            closeCustomerDialog();
        }}
        onRequestClose={() => !createCustomer.isPending && !customerFormDirty}
        returnFocusRef={newCustomerButtonRef}
        title="Новый клиент"
      >
        <div className="form-stack">
          <Field
            {...(displayNameError ? { errorMessage: displayNameError } : {})}
            label="Имя"
            onChange={(displayName) =>
              setForm((value) => ({ ...value, displayName }))
            }
            ref={displayNameRef}
            value={form.displayName}
          />
          <Field
            {...(phoneError ? { errorMessage: phoneError } : {})}
            label="Телефон"
            onChange={(phone) => setForm((value) => ({ ...value, phone }))}
            ref={phoneRef}
            value={form.phone}
          />
          <Field
            {...(emailError ? { errorMessage: emailError } : {})}
            label="Email"
            onChange={(email) => setForm((value) => ({ ...value, email }))}
            ref={emailRef}
            type="email"
            value={form.email}
          />
          {formError ? (
            <Alert title="Проверьте форму" tone="warning">
              {formError}
            </Alert>
          ) : null}
          {conflict ? (
            <Alert title="Клиент не создан" tone="danger">
              {conflict.message}
            </Alert>
          ) : createCustomer.isError ? (
            <ProblemAlert error={createCustomer.error} />
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
