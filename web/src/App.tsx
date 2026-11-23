import { Announcer } from './announce';
import { AppShell, useHashRoute } from './AppShell';
import { useMissionState } from './api';
import { OperationsPage, DemoBar } from './Operations';
import { DocumentsPage } from './pages/Documents';
import { DirectoryPage } from './pages/Directory';

export { DemoBar, LiveLog, InProgress, InboxCard, CallCta, TopBar, Count } from './Operations';

export function App() {
  const [route, go] = useHashRoute();
  const { mission } = useMissionState();
  return (
    <Announcer>
      <AppShell route={route} onNavigate={go} mission={mission}>
        {route === 'documents' && <DocumentsPage />}
        {route === 'directory' && <DirectoryPage />}
        {route === 'ops' && <OperationsPage />}
      </AppShell>
    </Announcer>
  );
}