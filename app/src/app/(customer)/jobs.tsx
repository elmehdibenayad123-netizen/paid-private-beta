import { SafeAreaView } from 'react-native-safe-area-context';
import { JobsList } from '../../features/activity/ActivityLists.tsx';
export default function Jobs() { return <SafeAreaView edges={['top']} style={{ flex: 1 }}><JobsList side="customer" /></SafeAreaView>; }
