import { useMissionState } from '../api';
import { OpsIntel } from '../OpsIntel';

export function IntelPage() {
  const { mission, refresh } = useMissionState();
  return (
    <div className="page intel-page">
      <header className="page-h">
        <h1>Mission intel</h1>
      </header>
      <OpsIntel mission={mission} refresh={() => void refresh()} />
    </div>
  );
}
