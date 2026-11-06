import { SafeAreaView } from 'react-native-safe-area-context';
import { RequestsList } from '../../features/activity/ActivityLists.tsx';
export default function Requests() { return <SafeAreaView edges={['top']} style={{ flex: 1 }}><RequestsList side="customer" /></SafeAreaView>; }
