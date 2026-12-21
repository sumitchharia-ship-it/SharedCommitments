import { useCallback, useState } from 'react';
import { RefreshControl } from 'react-native';
import { useApp } from '../state/AppState';

/** Pull down on a list to reload it from the server. */
export function usePullToRefresh() {
  const { refresh, showToast } = useApp();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } catch {
      showToast("Couldn't refresh. Check your connection and try again.");
    } finally {
      setRefreshing(false);
    }
  }, [refresh, showToast]);
  return <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />;
}
