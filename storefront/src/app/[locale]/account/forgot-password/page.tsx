import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { ForgotPasswordForm } from "@/components/account/password-reset-forms";
import { getSiteContact } from "@/lib/site-contact";
import type { Locale } from "@/i18n/routing";

type PageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "account" });
  return {
    title: t("resetTitle"),
    robots: { index: false, follow: false },
  };
}

export default async function ForgotPasswordPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const contact = await getSiteContact(locale as Locale);

  return <ForgotPasswordForm whatsappHref={contact.whatsappHref} />;
}
