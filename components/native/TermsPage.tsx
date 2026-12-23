import LegalPage from "./LegalPage";
import type { PageContent } from "@/lib/content";

export default function TermsPage({ content }: { content: PageContent }) {
  return <LegalPage content={content} active="/terms/" />;
}
