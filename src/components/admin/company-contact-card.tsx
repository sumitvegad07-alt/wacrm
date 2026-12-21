"use client";

/**
 * "How to reach this company" — the top card on Superadmin → Companies → a company.
 *
 * Added 2026-12-21. The founder opened the Companies table, saw a new sign-up
 * and had no way to contact them: the panel listed the company and its plan but
 * never its phone number, e-mail or address, all of which were already in the
 * database. See lib/admin/company-contact.ts for where each field comes from and
 * why the sign-up contact and the registered company details are kept apart.
 *
 * Every value is also one tap to act on: `tel:` dials, `mailto:` composes,
 * `wa.me` opens WhatsApp where a country code can be established honestly, and
 * the copy button exists because half the time the number is being pasted into
 * something else.
 */

import { useState } from "react";
import {
  Building2,
  Check,
  Copy,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Receipt,
  UserCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DetailGrid, DetailSection } from "@/components/shared";
import {
  companyContactDetails,
  locationLine,
  whatsappNumber,
  type ContactAccountRow,
  type ContactProfileRow,
} from "@/lib/admin/company-contact";

/** A value with a label, an optional action link, and a copy button. */
function Field({
  icon,
  label,
  value,
  href,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  href?: string | null;
  hint?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — the value is on screen and selectable anyway */
    }
  };

  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
        {value ? (
          <div className="flex items-center gap-2">
            {href ? (
              <a
                href={href}
                className="truncate text-sm font-medium text-foreground hover:text-primary hover:underline"
              >
                {value}
              </a>
            ) : (
              <span className="truncate text-sm font-medium text-foreground">{value}</span>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={copy}
              title={`Copy ${label.toLowerCase()}`}
              aria-label={`Copy ${label.toLowerCase()}`}
              className="size-6 shrink-0 p-0 text-muted-foreground hover:text-foreground"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </div>
        ) : (
          // Said plainly, so a blank line never reads as a broken screen.
          <p className="text-sm italic text-muted-foreground">Not provided</p>
        )}
        {value && hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

export function CompanyContactCard({
  account,
  members,
}: {
  account: ContactAccountRow | null | undefined;
  members: readonly ContactProfileRow[] | null | undefined;
}) {
  const { signup, registered, isEmpty } = companyContactDetails(account, members);
  const where = locationLine(registered);

  const signupWa = whatsappNumber(signup.phone, registered.country);
  const registeredWa = whatsappNumber(registered.phone, registered.country);

  const website = registered.website
    ? registered.website.startsWith("http")
      ? registered.website
      : `https://${registered.website}`
    : null;

  return (
    <DetailSection
      className="space-y-5"
      title={
        <span className="flex items-center gap-2">
          <Phone className="h-5 w-5 text-primary" />
          Contact details
        </span>
      }
    >

      {isEmpty && (
        <p className="text-sm text-muted-foreground">
          Nothing was captured for this company — no phone number, e-mail or
          address. That is unusual: the sign-up form asks for a name, e-mail and
          phone, so an account with none of them was almost certainly created
          another way.
        </p>
      )}

      {/* The person who signed up. Present from the minute the account exists,
          which is exactly the case this card was added for. */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-foreground">
          Signed up by
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            from the sign-up form
          </span>
        </h3>
        <DetailGrid cols={2}>
          <Field
            icon={<UserCircle2 className="h-4 w-4" />}
            label="Name"
            value={signup.name}
          />
          <Field
            icon={<Mail className="h-4 w-4" />}
            label="Email"
            value={signup.email}
            href={signup.email ? `mailto:${signup.email}` : null}
          />
          <Field
            icon={<Phone className="h-4 w-4" />}
            label="Phone"
            value={signup.phone}
            href={signup.phone ? `tel:${signup.phone}` : null}
          />
          {signupWa && (
            <Field
              icon={<MessageCircle className="h-4 w-4" />}
              label="WhatsApp"
              value={`+${signupWa}`}
              href={`https://wa.me/${signupWa}`}
            />
          )}
        </DetailGrid>
      </div>

      {/* Filled in later by the customer's own admin under Company Profile, so
          on a fresh sign-up most of this reads "Not provided" — correctly. */}
      <div className="space-y-4 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-foreground">
          Registered company details
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            set by the customer under Company Profile
          </span>
        </h3>
        <DetailGrid cols={2}>
          <Field
            icon={<UserCircle2 className="h-4 w-4" />}
            label="Contact person"
            value={registered.contactPerson}
          />
          <Field
            icon={<Mail className="h-4 w-4" />}
            label="Registered email"
            value={registered.email}
            href={registered.email ? `mailto:${registered.email}` : null}
          />
          <Field
            icon={<Phone className="h-4 w-4" />}
            label="Registered phone"
            value={registered.phone}
            href={registered.phone ? `tel:${registered.phone}` : null}
          />
          {registeredWa && (
            <Field
              icon={<MessageCircle className="h-4 w-4" />}
              label="WhatsApp"
              value={`+${registeredWa}`}
              href={`https://wa.me/${registeredWa}`}
            />
          )}
          <Field
            icon={<MapPin className="h-4 w-4" />}
            label="Address"
            value={registered.address}
          />
          <Field
            icon={<Building2 className="h-4 w-4" />}
            label="City / state / pincode"
            value={where}
          />
          <Field
            icon={<Globe className="h-4 w-4" />}
            label="Website"
            value={registered.website}
            href={website}
          />
          <Field
            icon={<Receipt className="h-4 w-4" />}
            label="GST number"
            value={registered.gstNumber}
          />
        </DetailGrid>
      </div>
    </DetailSection>
  );
}
