import LegalPage from "./LegalPage";
import type { PageContent } from "@/lib/content";

export default function PrivacyPage({ content }: { content: PageContent }) {
  return <LegalPage content={content} active="/privacy/" />;
}
