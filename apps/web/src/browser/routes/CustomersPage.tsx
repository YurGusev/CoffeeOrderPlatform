import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { Alert, Button, Dialog, Empty, Field, Icon, Loading } from "@coffee-platform/ui";
import { useNavigate, useSearchParams } from "react-router-dom";
import type {
  CustomerCreateRequest,
  CustomerSummary,
} from "@coffee-platform/generated-client-v1";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client.js";
import { ProblemAlert, problemFieldError } from "../api/problem.js";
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
  const displayNameError =
    problemFieldError(createCustomer.error, "displayName") ??
    (formError && !form.displayName.trim() ? "Укажите имя." : undefined);
  const phoneError =
    problemFieldError(createCustomer.error, "phone") ??
    (formError && !form.phone.trim() && !form.email.trim()
      ? "Укажите телефон или email."
      : undefined);
  const emailError = problemFieldError(createCustomer.error, "email");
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
    return (
      <div className="customers-page">
        <PageHeader
          description={`Клиент / ${fullCard.customerRef}`}
          eyebrow={`Карточка / ${fullCard.customerRef}`}
        >
          {fullCard.displayName}
        </PageHeader>
        <button
          className="customers-back"
          onClick={() => setFullCard(undefined)}
          type="button"
        >
          ← Вернуться к списку
        </button>
        <section className="surface customers-canvas customers-detail-canvas">
          <CustomerDetails
            customer={fullCard}
            history={history.data?.items}
            historyState={historyState}
            onNewOrder={() => startOrder(fullCard)}
            onRetryHistory={() => void history.refetch()}
            stats={statsByRef.get(fullCard.customerRef)}
            variant="full"
          />
        </section>
      </div>
    );
  }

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
          </div>
        </div>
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
        <div className="customers-table-scroll">
          {!customerAccessDenied ? (
            <table className="entity-registry">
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
                  <th className="right" scope="col">
                    Последний заказ
                  </th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {items.map((customer) => {
                  const expanded =
                    expandedCustomerRef === customer.customerRef;
                  const customerStats = statsByRef.get(customer.customerRef);
                  const detailId = `customer-detail-${customer.customerRef}`;
                  return (
                    <Fragment key={customer.customerRef}>
                      <tr
                        className={`click${expanded ? " selected" : ""}`}
                        onClick={() => toggleCustomer(customer.customerRef)}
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
                        <td className="right">
                          {customerStats
                            ? formatRegistryDate(customerStats.lastOrderAt)
                            : "—"}
                        </td>
                        <td>
                          <button
                            aria-controls={detailId}
                            aria-expanded={expanded}
                            aria-label={`История заказов: ${customer.displayName}`}
                            className="customers-disclosure"
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleCustomer(customer.customerRef);
                            }}
                            type="button"
                          >
                            <Icon name="chevron" size={14} />
                          </button>
                        </td>
                      </tr>
                      {expanded ? (
                        <tr className="customers-detail-row" id={detailId}>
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
              </tbody>
            </table>
          ) : null}
          {customers.isSuccess &&
          !customerAccessDenied &&
          items.length === 0 ? (
            <Empty
              description="Измените запрос или создайте клиента."
              title="Клиенты не найдены"
            />
          ) : null}
        </div>
        <div className="customers-foot">
          <span>{items.length} клиентов</span>
          <span>
            {customers.data?.nextCursor ? (
              <Button
                onPress={() => {
                  const next = new URLSearchParams(params);
                  next.set("cursor", customers.data?.nextCursor ?? "");
                  setParams(next);
                }}
                variant="quiet"
              >
                Следующая страница
              </Button>
            ) : null}
          </span>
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
        isOpen={dialogOpen}
        isKeyboardDismissDisabled={
          createCustomer.isPending || customerFormDirty
        }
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
          {createCustomer.isError ? (
            <ProblemAlert error={createCustomer.error} />
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
