"use client";

import { useState } from "react";
import Link from "next/link";
import type { AttentionAction, AttentionItem } from "@/types/attention-item";
import { MailComposeModal } from "@/components/emails/mail-compose-modal";
import { ActionMenu, ActionMenuItem } from "@/components/relationship/action-menu";
import { telHref } from "@/lib/compose-actions";
import { attentionWho, sentenceCaseAction } from "@/lib/attention-focus";
import { IconLabel, SmartCRMIcon } from "@/components/ui/smartcrm-icon";
import type { SmartCRMIconName } from "@/lib/smartcrm-visual-language";

const ACTION_ICONS: Partial<Record<AttentionAction["kind"], SmartCRMIconName>> = {
  draft_email: "email",
  schedule_meeting: "meeting",
  create_contact: "contact",
  create_activity: "meeting",
  build_document_set: "documentSet",
  create_transmission_package: "documentSet",
  navigate: "search",
  complete_commitment: "healthy",
};

export function AttentionActionButtons({
  actions,
  attentionItem,
  onDraftEmail,
  onDoVerb,
  onNoAction,
  onScheduleMeeting,
  menuLabel,
  compact = false,
}: {
  actions: AttentionAction[];
  attentionItem?: AttentionItem;
  onDraftEmail?: (item: AttentionItem) => void;
  onDoVerb?: (item: AttentionItem) => void;
  /** User explicitly chooses not to act on this attention item. */
  onNoAction?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
  menuLabel?: string;
  compact?: boolean;
}) {
  if (actions.length === 0 && !onNoAction) return null;

  const showMenu = actions.length > 1 || Boolean(onNoAction && attentionItem);

  if (!showMenu && actions.length === 1) {
    const action = actions[0]!;
    return (
      <AttentionActionButton
        action={action}
        attentionItem={attentionItem}
        onDraftEmail={onDraftEmail}
        onDoVerb={onDoVerb}
        onScheduleMeeting={onScheduleMeeting}
        compact={compact}
      />
    );
  }

  return (
    <ActionMenu
      label={
        menuLabel ? (
          menuLabel
        ) : (
          <IconLabel icon="search" iconSize="xs">
            {compact ? "Actions" : "Take action"}
          </IconLabel>
        )
      }
      align="right"
      className={
        menuLabel
          ? "text-[13px] font-semibold text-carbon-blue"
          : "text-[12px] font-semibold text-upcycle-orange"
      }
    >
      {actions.map((action) => (
          <AttentionActionEntries
          key={`${action.kind}-${action.label}`}
          action={action}
          attentionItem={attentionItem}
          onDraftEmail={onDraftEmail}
          onDoVerb={onDoVerb}
          onScheduleMeeting={onScheduleMeeting}
        />
      ))}
      {attentionItem && onNoAction ? (
        <>
          <div className="my-1 border-t border-carbon-blue/10" role="separator" />
          <ActionMenuItem onClick={() => onNoAction(attentionItem)}>
            <span className="inline-flex items-center gap-1.5 text-carbon-blue/55">
              <SmartCRMIcon name="healthy" size="xs" />
              Set aside
            </span>
          </ActionMenuItem>
        </>
      ) : null}
    </ActionMenu>
  );
}

function ActionLabel({ action }: { action: AttentionAction }) {
  const icon = ACTION_ICONS[action.kind];
  const label = sentenceCaseAction(action.label);
  if (!icon) return <>{label}</>;
  return (
    <IconLabel icon={icon} iconSize="xs">
      {label}
    </IconLabel>
  );
}

function buildAttentionMailPreset(
  email: string,
  attentionItem?: AttentionItem,
) {
  return {
    toEmail: email,
    subject: attentionItem?.sourceObjectName || undefined,
    opportunityId:
      attentionItem?.objectType === "Opportunity"
        ? attentionItem.sourceObjectId
        : null,
    contactId:
      attentionItem?.objectType === "Contact"
        ? attentionItem.sourceObjectId
        : null,
    companyId: attentionItem?.companyId || null,
  };
}

/** Flat menu entries — no nested ActionMenu (nested portals broke mail link clicks). */
function AttentionActionEntries({
  action,
  attentionItem,
  onDraftEmail,
  onDoVerb,
  onScheduleMeeting,
}: {
  action: AttentionAction;
  attentionItem?: AttentionItem;
  onDraftEmail?: (item: AttentionItem) => void;
  onDoVerb?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
}) {
  const [composeOpen, setComposeOpen] = useState(false);

  if (action.kind === "draft_email" && attentionItem && onDraftEmail) {
    return (
      <ActionMenuItem onClick={() => onDraftEmail(attentionItem)}>
        <ActionLabel action={action} />
      </ActionMenuItem>
    );
  }

  if (action.kind === "draft_email" && action.email) {
    return (
      <>
        <ActionMenuItem onClick={() => setComposeOpen(true)}>
          <IconLabel icon="email" iconSize="xs">
            Draft email
            {attentionItem
              ? ` to ${attentionWho(attentionItem).person ?? attentionWho(attentionItem).label}`
              : ""}
          </IconLabel>
        </ActionMenuItem>
        <MailComposeModal
          open={composeOpen}
          onClose={() => setComposeOpen(false)}
          preset={buildAttentionMailPreset(action.email, attentionItem)}
        />
      </>
    );
  }

  return (
    <AttentionActionButton
      action={action}
      attentionItem={attentionItem}
      onDraftEmail={onDraftEmail}
      onDoVerb={onDoVerb}
      onScheduleMeeting={onScheduleMeeting}
      asMenuItem
    />
  );
}

function AttentionActionButton({
  action,
  attentionItem,
  onDraftEmail,
  onDoVerb,
  onScheduleMeeting,
  compact = false,
  asMenuItem = false,
}: {
  action: AttentionAction;
  attentionItem?: AttentionItem;
  onDraftEmail?: (item: AttentionItem) => void;
  onDoVerb?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
  compact?: boolean;
  asMenuItem?: boolean;
}) {
  const [composeOpen, setComposeOpen] = useState(false);
  const className = asMenuItem
    ? "block w-full px-3 py-1.5 text-left text-[12px] font-medium text-carbon-blue hover:bg-carbon-blue/[0.04]"
    : `inline-flex items-center gap-1 border border-carbon-blue/12 px-2.5 py-1 text-[11px] font-semibold text-carbon-blue transition-colors hover:border-upcycle-orange/30 hover:text-upcycle-orange ${
        compact ? "" : ""
      }`;

  const label = <ActionLabel action={action} />;

  if (action.kind === "create_activity" && attentionItem && onDoVerb) {
    return (
      <button
        type="button"
        role={asMenuItem ? "menuitem" : undefined}
        onClick={() => onDoVerb(attentionItem)}
        className={className}
      >
        {label}
      </button>
    );
  }

  if (action.kind === "schedule_meeting" && attentionItem && onScheduleMeeting) {
    return (
      <button type="button" onClick={() => onScheduleMeeting(attentionItem)} className={className}>
        {label}
      </button>
    );
  }

  if (action.kind === "draft_email" && attentionItem && onDraftEmail) {
    return (
      <button type="button" onClick={() => onDraftEmail(attentionItem)} className={className}>
        {label}
      </button>
    );
  }

  if (action.kind === "draft_email" && action.email) {
    return (
      <>
        <button
          type="button"
          onClick={() => setComposeOpen(true)}
          className={className}
        >
          {label}
        </button>
        <MailComposeModal
          open={composeOpen}
          onClose={() => setComposeOpen(false)}
          preset={buildAttentionMailPreset(action.email, attentionItem)}
        />
      </>
    );
  }

  if (
    action.href?.startsWith("http") ||
    action.href?.startsWith("mailto:") ||
    action.href?.startsWith("tel:")
  ) {
    const openInTab = action.href.startsWith("http");
    return (
      <a
        href={action.href}
        target={openInTab ? "_blank" : undefined}
        rel={openInTab ? "noopener noreferrer" : undefined}
        className={className}
      >
        {label}
      </a>
    );
  }

  if (action.phone && action.kind === "navigate") {
    return (
      <a href={telHref(action.phone)} className={className}>
        {label}
      </a>
    );
  }

  if (action.href) {
    return (
      <Link href={action.href} className={className}>
        {label}
      </Link>
    );
  }

  return <span className={className}>{label}</span>;
}
