import type { WriteBase } from "./harness.document.ts";
import { joinPath, type ListWrite, listOwnRows } from "./harness.files.ts";
import { isRecord } from "./inbound.contract.ts";
import type { OfferedModel } from "./proxy.models.ts";

type PickerRow = { model: string; label: string; description: string; behavesAs: string };

const PICKER_OPTIONS_PATH = ["modelPicker", "options"] as const;
// why: a route name is not in Claude Code's model catalog, so it warns on every run; behavesAs maps the row to a model it knows (Claude Code 2.1.257+, code.claude.com/docs/en/settings.md#modelpicker), Sonnet 4.6 per the SPEC
const BEHAVES_AS = "claude-sonnet-4-6";

function composePickerList(models: readonly OfferedModel[]): ListWrite {
  const list: ListWrite = {
    keyPath: PICKER_OPTIONS_PATH,
    offer: (ownRows) => composeOfferedRows(ownRows, models),
  };

  return list;
}

// why: a row the user wrote for the same model wins, so Connect never shows a model twice
function composeOfferedRows(
  ownRows: readonly unknown[],
  models: readonly OfferedModel[],
): PickerRow[] {
  const ownModels = new Set(
    ownRows.flatMap((row) => (isRecord(row) && typeof row.model === "string" ? [row.model] : [])),
  );
  const rows = models
    .filter((offered) => !ownModels.has(offered.id))
    .map<PickerRow>((offered) => ({
      model: offered.id,
      label: offered.label,
      description: offered.description,
      behavesAs: BEHAVES_AS,
    }));

  return rows;
}

// why: rows written for other routes or keys point at names the proxy no longer routes, so the card asks for Apply again; a list Connect leaves alone is never outdated
function isPickerOutdated(base: WriteBase, models: readonly OfferedModel[]): boolean {
  const known = base.record?.lists?.[joinPath(PICKER_OPTIONS_PATH)];
  const ownRows = listOwnRows(base.values, PICKER_OPTIONS_PATH, known);

  if (ownRows === undefined) {
    return false;
  }

  const current = base.values.read(PICKER_OPTIONS_PATH);
  const currentRows = current.isSet ? current.value : [];
  const expectedRows = [...ownRows, ...composeOfferedRows(ownRows, models)];
  const isOutdated = JSON.stringify(currentRows) !== JSON.stringify(expectedRows);

  return isOutdated;
}

export type { PickerRow };
export { composeOfferedRows, composePickerList, isPickerOutdated };
