/* Strict next-intl provider for tests (spec NFR-7): any i18n error — above all a
   missing message key — is thrown while rendering, so the test fails instead of
   quietly showing the fallback key. Preloaded with the `runs` and `common` English
   message files that the run trace drawer reads. */
import React from "react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import runs from "../../messages/en/runs.json";
import common from "../../messages/en/common.json";

export function StrictIntl({
  messages,
  children,
}: {
  messages: AbstractIntlMessages;
  children: React.ReactNode;
}) {
  return (
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={messages}
      onError={(error) => {
        throw error;
      }}
    >
      {children}
    </NextIntlClientProvider>
  );
}

/** StrictIntl with the real English `runs` + `common` files. */
export function StrictRunsIntl({ children }: { children: React.ReactNode }) {
  return <StrictIntl messages={{ runs, common }}>{children}</StrictIntl>;
}
