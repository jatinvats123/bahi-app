import { CommandView } from "@/components/command/CommandView";
import { getSignedIn, shopPage } from "@/lib/auth/session";
import { Landing } from "@/components/landing/Landing";
import { getPublicConfig } from "@/lib/config";
import { listClients } from "@/lib/store/customers";

export default async function CommandPage() {
  if (!(await getSignedIn())) return <Landing />;
  return shopPage(async (me) => {
    const config = getPublicConfig();
    // Names and aliases only: the browser resolves spoken client names for the confirm strip, never sees emails.
    const clients = (await listClients()).map(({ id, name, aliases, contact }) => ({ id, name, aliases, contact }));
    return <CommandView businessName={config.businessName} approvalThresholdInr={config.approvalThresholdInr} approvalsChannel={config.slackApprovalsChannel} clients={clients} role={me.role} />;
  });
}
