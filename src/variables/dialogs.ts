import type { NullPrototype } from "../null-prototype";
import { serializeConfirmDialog } from "@antelopejs/interface-dms/base/confirm-dialog";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import type { FormField } from "@antelopejs/interface-dms/base/form-types";
import type {
  ConfirmDialog,
  ConfirmDialogSerialized,
} from "@antelopejs/interface-dms/base/types/confirm-dialog";
import { revokedNotice } from "../connection/revoked";
import { missingProjectText } from "../connection/missing";
import { listed } from "../setup/lacks-text";
import {
  formatRef,
  type RowMap,
  type RowRef,
  type RowState,
  type VariableRow,
} from "./model";
import type { PartRead, ReadEnvironments, ReadRows, Unread } from "./read";

type DialogOf<Row extends VariableRow> = (
  row: Row,
  read: ReadRows,
) => ConfirmDialog;

type DialogTable = { [S in RowState]: DialogOf<RowMap[S]> };

interface DialogText {
  readonly title: string;
  readonly description: string;
}

const UNAVAILABLE: NullPrototype<
  Record<Exclude<Unread["kind"], "revoked">, DialogText>
> = {
  __proto__: null,
  disconnected: {
    title: "Not connected to AntelopeJS Cloud",
    description: "Connect this DMS on the Connection page first.",
  },
  no_project: {
    title: "No project chosen",
    description:
      "Choose the project this DMS publishes on the Connection page first.",
  },
  missing: {
    title: "AntelopeJS Cloud has no such project any more",
    get description() {
      return missingProjectText("Choose the project this DMS publishes again.");
    },
  },
  forbidden: {
    title: "AntelopeJS Cloud does not allow this token here",
    description: "Its access does not cover the variables of this project.",
  },
  unreachable: {
    title: "AntelopeJS Cloud did not answer",
    description: "Try again in a moment.",
  },
};

const GONE: DialogText = {
  title: "This variable is gone",
  description: "AntelopeJS Cloud no longer lists it here.",
};

function blocked(text: DialogText): ConfirmDialogSerialized {
  return serializeConfirmDialog({ ...text, blocked: true });
}

/**
 * The dialog of an action the page cannot run: why it cannot read the
 * project. A person whose sign-in was revoked is told where to sign in
 * again, a refused token of a development environment is not.
 */
export function unavailableDialog(read: Unread): ConfirmDialogSerialized {
  if (read.kind !== "revoked") return blocked(UNAVAILABLE[read.kind]);
  const { title, description } = revokedNotice(read, {
    description: "Sign in again on the Connection page.",
  });
  return blocked({ title, description });
}

function where(row: VariableRow): string {
  if (row.feeds.length > 0) {
    return `Feeds ${listed(row.feeds)} on ${row.environmentName}.`;
  }
  if (row.state !== "missing") {
    return `Set on ${row.serviceName} on ${row.environmentName}.`;
  }
  return row.serviceName === undefined
    ? `Not set on ${row.environmentName}.`
    : `${row.serviceName} reads it and does not hold it on ${row.environmentName}.`;
}

function secretValueField(): FormField {
  return {
    id: "value",
    label: "Value",
    required: true,
    type: new DefaultDataTypes.PasswordType(),
  };
}

function secretFlagField(): FormField {
  return {
    id: "secret",
    label: "Secret",
    description: "A secret can be replaced, never read back",
    type: new DefaultDataTypes.BooleanType(),
    defaultValue: true,
  };
}

function serviceField(
  services: readonly { readonly label: string; readonly value: string }[],
): FormField {
  return {
    id: "serviceId",
    label: "Service",
    required: true,
    type: new DefaultDataTypes.SelectType({ items: [...services] }),
  };
}

const VALUE_DIALOGS: DialogTable = {
  wired: (row) => ({
    title: `${row.key} follows ${row.publisherName} · ${row.publishedKey}`,
    description: `AntelopeJS Cloud sets it from what ${row.publisherName} publishes. Remove it from ${row.serviceName} to provide a value of your own.`,
    icon: "i-ph-link",
    blocked: true,
  }),
  secret: (row) => ({
    title: `Replace ${row.key}`,
    description: `${where(row)} AntelopeJS Cloud never sends a secret back, so the current value stays hidden.`,
    icon: "i-ph-lock-key",
    confirmLabel: "Save secret",
    fields: [secretValueField()],
  }),
  plain: (row) => ({
    title: `Set ${row.key}`,
    description: where(row),
    icon: "i-ph-pencil-simple",
    confirmLabel: "Save value",
    fields: [
      {
        id: "value",
        label: "Value",
        required: true,
        type: new DefaultDataTypes.StringType(),
        defaultValue: row.value,
      },
    ],
  }),
  missing: (row, read) => {
    if (row.serviceName !== undefined) {
      return {
        title: `Set ${row.key} on ${row.serviceName}`,
        description: where(row),
        icon: "i-ph-lock-key",
        confirmLabel: "Save secret",
        fields: [secretValueField(), secretFlagField()],
      };
    }
    const services =
      read.environments.find(({ id }) => id === row.environmentId)?.services ??
      [];
    if (services.length === 0) {
      return {
        title: `Set ${row.key}`,
        description: `No service runs on ${row.environmentName} yet.`,
        blocked: true,
      };
    }
    return {
      title: `Set ${row.key}`,
      description: where(row),
      icon: "i-ph-lock-key",
      confirmLabel: "Save secret",
      fields: [
        serviceField(
          services.map(({ id, name }) => ({ label: name, value: id })),
        ),
        secretValueField(),
        secretFlagField(),
      ],
    };
  },
};

const REMOVE_WARNINGS: Record<Exclude<RowState, "missing">, string> = {
  wired:
    "AntelopeJS Cloud stops wiring it; the service no longer receives the resource's value.",
  secret: "The value cannot be recovered.",
  plain: "The service no longer receives this value.",
};

function removal(row: RowMap["wired" | "secret" | "plain"]): ConfirmDialog {
  return {
    title: `Remove ${row.key} from ${row.serviceName} on ${row.environmentName}?`,
    description: REMOVE_WARNINGS[row.state],
    icon: "i-ph-trash",
    color: "error",
    confirmLabel: "Remove",
  };
}

const REMOVE_DIALOGS: DialogTable = {
  wired: removal,
  secret: removal,
  plain: removal,
  missing: (row) => ({
    title: `${row.key} has no value on ${row.environmentName}`,
    description: "There is nothing to remove.",
    blocked: true,
  }),
};

function dialogFor<S extends RowState>(
  dialogs: DialogTable,
  state: S,
  row: RowMap[S],
  read: ReadRows,
): ConfirmDialog {
  return dialogs[state](row, read);
}

function rowDialog(
  dialogs: DialogTable,
  read: PartRead<ReadRows>,
  ref: RowRef | undefined,
): ConfirmDialogSerialized {
  if (read.kind !== "ok") return unavailableDialog(read);
  const id = ref && formatRef(ref);
  const row = read.rows.find((candidate) => candidate.ref === id);
  if (!row) return blocked(GONE);
  return serializeConfirmDialog(dialogFor(dialogs, row.state, row, read));
}

export function valueDialog(
  read: PartRead<ReadRows>,
  ref: RowRef | undefined,
): ConfirmDialogSerialized {
  return rowDialog(VALUE_DIALOGS, read, ref);
}

export function removeDialog(
  read: PartRead<ReadRows>,
  ref: RowRef | undefined,
): ConfirmDialogSerialized {
  return rowDialog(REMOVE_DIALOGS, read, ref);
}

/**
 * The Add variable dialog, offering the services of the environment the page
 * shows, `environment`, or of every environment when it names none the
 * project has.
 */
export function addDialog(
  read: PartRead<ReadEnvironments>,
  environment: string | undefined,
): ConfirmDialogSerialized {
  if (read.kind !== "ok") return unavailableDialog(read);
  const shown = read.environments.filter(({ name }) => name === environment);
  const offered = shown.length > 0 ? shown : read.environments;
  const services = offered.flatMap(({ name, services: running }) =>
    running.map(({ id, name: service }) => ({
      label: `${name} · ${service}`,
      value: id,
    })),
  );
  if (services.length === 0) {
    return blocked({
      title: "This project runs no service yet",
      description: "A variable is set on a service of an environment.",
    });
  }
  return serializeConfirmDialog({
    title: "Add a variable",
    description:
      shown.length > 0
        ? `Set it on one service of ${environment}.`
        : "Set it on one service of one environment.",
    icon: "i-ph-plus",
    confirmLabel: "Add variable",
    fields: [
      serviceField(services),
      {
        id: "key",
        label: "Name",
        required: true,
        type: new DefaultDataTypes.StringType(),
      },
      secretValueField(),
      secretFlagField(),
    ],
  });
}
