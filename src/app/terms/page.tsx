import React from 'react';
import TermsPage from '../../pages/TermsPage';
import type { Metadata } from '../layout';

export const metadata: Metadata = {
  title: 'Terms & Conditions — Zulora AI & Developer API Gateway',
  description:
    'Terms of Service and Developer API Gateway terms for Zulora AI (zulora.in): acceptable use, API key quotas, Free vs Pro plans, intellectual property, and liability.',
  alternates: {
    canonical: 'https://zulora.in/terms'
  },
  openGraph: {
    title: 'Terms & Conditions — Zulora AI',
    description: 'Terms governing Zulora AI Workspace, Pro plans, and the OpenAI-compatible Developer API Gateway.',
    url: 'https://zulora.in/terms',
    type: 'website'
  }
};

export default function TermsRoutePage() {
  return <TermsPage />;
}
