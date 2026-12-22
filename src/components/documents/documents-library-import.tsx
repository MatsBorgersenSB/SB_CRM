"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { Sparkles } from "lucide-react";
import {
  classifyByFileName,
  suggestImportDocumentName,
} from "@/lib/mock-ai-parser";
import { suggestCompanyFromFiles } from "@/lib/document-library-owner";
import {
  buildCompanySmartDocIdentityPreview,
  buildSmartDocIdentityPreview,
} from "@/lib/smartdoc-identity";
import {
  importSmartDocWithFile,
  SmartDocUploadError,
} from "@/lib/smartdoc-browser-upload";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { canUploadSmartDocs } from "@/lib/permissions";
import { useAuth } from "@/context/auth-context";
import {
  DOCUMENT_INTENT_EVENT,
  consumeDocumentIntent,
} from "@/lib/create-document-intent";
import { ADD_DOCUMENT_EVENT } from "@/lib/add-document-intent";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import { opportunityPublicCode } from "@/types/pipeline";
import type {
  SmartDocCategory,
  SmartDocLibraryRecord,
  SmartDocOrigin,
} from "@/types/smartdoc-library";
import {
  SMARTDOC_CATEGORIES,
  SMARTDOC_ORIGIN_LABELS,
  SMARTDOC_ORIGINS,
  SMARTDOC_TYPES,
  suggestOriginForDocType,
} from "@/types/smartdoc-library";
import { documentHref } from "@/types/relationship-navigation";

type ImportQueueItem = {
  id: string;
  file: File;
  originalFileName: string;
  DocCategory: SmartDocCategory;
  DocType: string;
  DocumentName: string;
  Origin: SmartDocOrigin;
  Counterparty: string;
  reason: string;
  status: "ready" | "importing" | "done" | "error";
  error?: string;
  connectUrl?: string;
  result?: SmartDocLibraryRecord;
};

function newImportItemId(): string {
  return `imp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function classifyFileToQueueItem(file: File, ownerName: string): ImportQueueItem {
  const classified = classifyByFileName(file.name);
  return {
    id: newImportItemId(),
    file,
    originalFileName: file.name,
    DocCategory: classified.DocCategory,
    DocType: classified.DocType,
    DocumentName: suggestImportDocumentName({
      dealName: ownerName || "Document",
      docType: classified.DocType,
      originalFileName: file.name,
      referenceNumber: classified.referenceNumber,
    }),
    Origin: classified.Origin,
    Counterparty: classified.Counterparty ?? "",
    reason: classified.reason,
    status: "ready",
  };
}

export function DocumentsLibraryImport({
  companies,
  pipelines,
  library,
  onImported,
}: {
  companies: Company[];
  pipelines: PipelineRow[];
  library: SmartDocLibraryRecord[];
  onImported: (records: SmartDocLibraryRecord[]) => void;
}) {
  const { user } = useAuth();
  const canUpload = canUploadSmartDocs(user.role);
  const [dragActive, setDragActive] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [ownership, setOwnership] = useState<"company" | "opportunity">("company");
  const [dealId, setDealId] = useState("");
  const [queue, setQueue] = useState<ImportQueueItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(false);

  const selectedCompany = companies.find((company) => company.CompanyID === companyId);
  const companyDeals = useMemo(() => {
    if (!selectedCompany) return [];
    const ids = new Set(selectedCompany.pipelineIds);
    return pipelines.filter((deal) => ids.has(deal.id));
  }, [pipelines, selectedCompany]);

  const openImport = useCallback(() => {
    setHighlight(true);
    window.setTimeout(() => setHighlight(false), 1600);
    document.getElementById("documents-import")?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, []);

  useEffect(() => {
    const applyIntent = () => {
      const intent = consumeDocumentIntent();
      if (intent?.mode === "import" || intent?.mode === "create") {
        openImport();
      }
    };
    const onEvent = () => applyIntent();
    const timer = window.setTimeout(applyIntent, 0);
    window.addEventListener(ADD_DOCUMENT_EVENT, onEvent);
    window.addEventListener(DOCUMENT_INTENT_EVENT, onEvent);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(ADD_DOCUMENT_EVENT, onEvent);
      window.removeEventListener(DOCUMENT_INTENT_EVENT, onEvent);
    };
  }, [openImport]);

  const enqueueFiles = useCallback(
    (files: FileList | File[] | null) => {
      if (!canUpload) return;
      const list = files ? Array.from(files) : [];
      if (list.length === 0) return;

      const suggested = suggestCompanyFromFiles(
        list.map((file) => file.name),
        companies,
      );
      if (suggested && !companyId) {
        setCompanyId(suggested.CompanyID);
      }

      const ownerName =
        selectedCompany?.Title || suggested?.Title || "Document";
      setQueue((current) => {
        const existing = new Set(
          current.map((item) => `${item.originalFileName}:${item.file.size}`),
        );
        const next = list
          .filter((file) => !existing.has(`${file.name}:${file.size}`))
          .map((file) => {
            const item = classifyFileToQueueItem(file, ownerName);
            if (item.Origin === "external" && !item.Counterparty) {
              return {
                ...item,
                Counterparty: selectedCompany?.Title || suggested?.Title || "",
              };
            }
            return item;
          });
        return [...current, ...next];
      });
      setError(null);
    },
    [canUpload, companies, companyId, selectedCompany?.Title],
  );

  const updateQueueItem = (id: string, patch: Partial<ImportQueueItem>) => {
    setQueue((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const previewIds = useMemo(() => {
    const known = library.map((record) => record.SmartDocID);
    if (ownership === "company" && selectedCompany) {
      const companyCode = (
        selectedCompany.code?.trim() || selectedCompany.CompanyID
      ).toUpperCase();
      return queue.map((item) => {
        if (item.result?.SmartDocID) return item.result.SmartDocID;
        const preview = buildCompanySmartDocIdentityPreview(
          companyCode,
          selectedCompany.Title,
          item.DocCategory,
          item.DocType,
          known,
        );
        known.push(preview.documentId);
        return preview.documentId;
      });
    }
    const deal = pipelines.find((row) => row.id === dealId);
    if (ownership === "opportunity" && deal) {
      const plNumber = opportunityPublicCode(deal);
      return queue.map((item) => {
        if (item.result?.SmartDocID) return item.result.SmartDocID;
        const preview = buildSmartDocIdentityPreview(
          plNumber,
          deal.assetName,
          item.DocCategory,
          item.DocType,
          known,
        );
        known.push(preview.documentId);
        return preview.documentId;
      });
    }
    return queue.map(() => null);
  }, [dealId, library, ownership, pipelines, queue, selectedCompany]);

  const canSubmit =
    canUpload &&
    queue.some((item) => item.status === "ready" || item.status === "error") &&
    (ownership === "company" ? Boolean(companyId) : Boolean(dealId));

  const handleImportAll = async () => {
    if (!canSubmit) {
      setError(
        ownership === "company"
          ? "Choose the company that owns these files."
          : "Choose the opportunity these files belong to.",
      );
      return;
    }

    setSaving(true);
    setError(null);
    const imported: SmartDocLibraryRecord[] = [];
    const endpoint =
      ownership === "company"
        ? `/api/companies/${encodeURIComponent(companyId)}/smartdocs`
        : `/api/deals/${encodeURIComponent(dealId)}/smartdocs`;

    for (const item of queue) {
      if (item.status !== "ready" && item.status !== "error") continue;
      if (!item.DocumentName.trim()) {
        updateQueueItem(item.id, {
          status: "error",
          error: "Give this document a name.",
        });
        continue;
      }
      updateQueueItem(item.id, { status: "importing", error: undefined });
      try {
        const record = await importSmartDocWithFile({
          endpoint,
          headers: { [AUTH_ROLE_HEADER]: user.role },
          payload: {
            DocCategory: item.DocCategory,
            DocType: item.DocType,
            DocumentName: item.DocumentName.trim(),
            Origin: item.Origin,
            Counterparty:
              item.Origin === "external" ? item.Counterparty.trim() || undefined : undefined,
            originalFileName: item.originalFileName,
          },
          file: item.file,
          scope:
            ownership === "company"
              ? { kind: "company", companyId }
              : { kind: "opportunity", dealId },
        });
        imported.push(record);
        updateQueueItem(item.id, { status: "done", result: record });
      } catch (importError) {
        const uploadError =
          importError instanceof SmartDocUploadError ? importError : null;
        updateQueueItem(item.id, {
          status: "error",
          error:
            importError instanceof Error
              ? importError.message
              : "Import failed",
          connectUrl: uploadError?.connectUrl,
        });
      }
    }

    if (imported.length > 0) onImported(imported);
    setSaving(false);
  };

  const onDropZone = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (canUpload) setDragActive(true);
    },
    onDragLeave: () => setDragActive(false),
    onDrop: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragActive(false);
      enqueueFiles(event.dataTransfer.files);
    },
  };

  if (!canUpload) {
    return (
      <p className="text-[13px] text-carbon-blue/65">
        You can browse the library. Filing documents needs commercial or engineering access.
      </p>
    );
  }

  return (
    <div
      id="documents-import"
      className={`border p-4 ${
        highlight || dragActive
          ? "border-upcycle-orange bg-upcycle-orange/[0.04]"
          : "border-carbon-blue/10 bg-carbon-blue/[0.02]"
      }`}
    >
      <div
        {...onDropZone}
        className="border border-dashed border-carbon-blue/20 px-4 py-6 text-center"
      >
        <p className="text-sm font-medium text-carbon-blue">
          Drop files to file them
        </p>
        <p className="mt-1 text-[12px] text-carbon-blue/50">
          SmartAssist classifies each file. You confirm the owner and the filing.
        </p>
        <input
          type="file"
          multiple
          className="mt-3 text-[12px] text-carbon-blue/70"
          accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tiff,.svg,.eml,.zip"
          onChange={(event) => {
            enqueueFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {queue.length > 0 ? (
        <div className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                Company
              </span>
              <select
                value={companyId}
                onChange={(event) => {
                  setCompanyId(event.target.value);
                  setDealId("");
                  setOwnership("company");
                }}
                className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
              >
                <option value="">Choose a company</option>
                {companies
                  .slice()
                  .sort((a, b) => a.Title.localeCompare(b.Title))
                  .map((company) => (
                    <option key={company.CompanyID} value={company.CompanyID}>
                      {company.Title}
                    </option>
                  ))}
              </select>
            </label>

            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                Ownership
              </span>
              <select
                value={ownership}
                onChange={(event) =>
                  setOwnership(event.target.value as "company" | "opportunity")
                }
                className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
              >
                <option value="company">
                  Company document — stays on the company
                </option>
                <option value="opportunity" disabled={companyDeals.length === 0}>
                  Opportunity document
                  {companyDeals.length === 0 ? " (no deal on this company)" : ""}
                </option>
              </select>
            </label>
          </div>

          {ownership === "opportunity" ? (
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                Opportunity
              </span>
              <select
                value={dealId}
                onChange={(event) => setDealId(event.target.value)}
                className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
              >
                <option value="">Choose an opportunity</option>
                {companyDeals.map((deal) => (
                  <option key={deal.id} value={deal.id}>
                    {deal.assetName}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-[12px] text-carbon-blue/65">
              Supplier quotations and permits stay on the company. No opportunity required.
            </p>
          )}

          <div className="flex items-center gap-2">
            <Sparkles className="size-3.5 text-upcycle-orange" />
            <p className="text-[11px] font-semibold uppercase tracking-wider text-upcycle-orange">
              SmartAssist · {queue.length} document{queue.length === 1 ? "" : "s"}
            </p>
          </div>

          {queue.map((item, index) => (
            <div
              key={item.id}
              className="space-y-3 border border-upcycle-orange/20 bg-upcycle-orange/[0.04] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-[11px] text-carbon-blue/65">
                    {item.originalFileName}
                  </p>
                  <p className="mt-0.5 text-[12px] text-carbon-blue/60">{item.reason}</p>
                  {item.status === "importing" ? (
                    <p className="mt-1 text-[12px] font-medium text-upcycle-orange">
                      Importing to SharePoint…
                    </p>
                  ) : null}
                  {item.status === "error" && item.error ? (
                    <p className="mt-1 text-[12px] text-red-600">{item.error}</p>
                  ) : null}
                  {item.status === "done" && item.result ? (
                    <p className="mt-1 text-[12px] text-emerald-700">
                      Imported as{" "}
                      <Link
                        href={documentHref(item.result.SmartDocID)}
                        className="font-semibold text-upcycle-orange hover:underline"
                      >
                        {item.result.SmartDocID}
                      </Link>
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  disabled={saving || item.status === "importing"}
                  onClick={() =>
                    setQueue((current) => current.filter((row) => row.id !== item.id))
                  }
                  className="shrink-0 text-[12px] font-semibold text-carbon-blue/65 hover:text-carbon-blue disabled:opacity-40"
                >
                  Remove
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                    Category
                  </span>
                  <select
                    value={item.DocCategory}
                    disabled={item.status === "importing" || item.status === "done"}
                    onChange={(event) =>
                      updateQueueItem(item.id, {
                        DocCategory: event.target.value as SmartDocCategory,
                        Origin: suggestOriginForDocType(item.DocType),
                        status: item.status === "error" ? "ready" : item.status,
                        error: undefined,
                      })
                    }
                    className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue disabled:opacity-60"
                  >
                    {SMARTDOC_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                    Document type
                  </span>
                  <select
                    value={item.DocType}
                    disabled={item.status === "importing" || item.status === "done"}
                    onChange={(event) => {
                      const nextType = event.target.value;
                      updateQueueItem(item.id, {
                        DocType: nextType,
                        Origin: suggestOriginForDocType(nextType),
                        status: item.status === "error" ? "ready" : item.status,
                        error: undefined,
                      });
                    }}
                    className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue disabled:opacity-60"
                  >
                    {SMARTDOC_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                    Origin
                  </span>
                  <select
                    value={item.Origin}
                    disabled={item.status === "importing" || item.status === "done"}
                    onChange={(event) =>
                      updateQueueItem(item.id, {
                        Origin: event.target.value as SmartDocOrigin,
                        status: item.status === "error" ? "ready" : item.status,
                        error: undefined,
                      })
                    }
                    className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue disabled:opacity-60"
                  >
                    {SMARTDOC_ORIGINS.map((origin) => (
                      <option key={origin} value={origin}>
                        {SMARTDOC_ORIGIN_LABELS[origin]}
                      </option>
                    ))}
                  </select>
                </label>
                {item.Origin === "external" ? (
                  <label className="block">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                      Counterparty
                    </span>
                    <input
                      type="text"
                      value={item.Counterparty}
                      disabled={item.status === "importing" || item.status === "done"}
                      onChange={(event) =>
                        updateQueueItem(item.id, {
                          Counterparty: event.target.value,
                          status: item.status === "error" ? "ready" : item.status,
                          error: undefined,
                        })
                      }
                      className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue disabled:opacity-60"
                    />
                  </label>
                ) : (
                  <div className="flex items-end">
                    <p className="pb-2 text-[12px] text-carbon-blue/65">
                      Produced by Standard Bio
                    </p>
                  </div>
                )}
              </div>

              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/65">
                  File name
                </span>
                <input
                  type="text"
                  value={item.DocumentName}
                  disabled={item.status === "importing" || item.status === "done"}
                  onChange={(event) =>
                    updateQueueItem(item.id, {
                      DocumentName: event.target.value,
                      status: item.status === "error" ? "ready" : item.status,
                      error: undefined,
                    })
                  }
                  className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue disabled:opacity-60"
                />
              </label>

              {previewIds[index] ? (
                <p className="text-[12px] text-carbon-blue/55">
                  SmartDoc ID{" "}
                  <span className="font-mono font-semibold text-carbon-blue">
                    {previewIds[index]}
                  </span>
                </p>
              ) : null}
            </div>
          ))}

          {error ? <p className="text-[13px] text-red-600">{error}</p> : null}

          <button
            type="button"
            disabled={saving || !canSubmit}
            onClick={() => void handleImportAll()}
            className="border border-upcycle-orange bg-upcycle-orange px-4 py-2 text-[12px] font-semibold text-white disabled:opacity-50"
          >
            {saving ? "Uploading to SharePoint…" : "Confirm and file"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
