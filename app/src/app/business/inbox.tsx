import { SafeAreaView } from 'react-native-safe-area-context';
import { RequestsList } from '../../features/activity/ActivityLists.tsx';
import { CompanyGate } from '../../features/company/CompanyGate.tsx';
export default function Inbox() { return <SafeAreaView edges={['top']} style={{ flex: 1 }}><CompanyGate><RequestsList side="company" /></CompanyGate></SafeAreaView>; }
