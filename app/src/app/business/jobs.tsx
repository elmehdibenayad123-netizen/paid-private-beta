import { SafeAreaView } from 'react-native-safe-area-context';
import { JobsList } from '../../features/activity/ActivityLists.tsx';
import { CompanyGate } from '../../features/company/CompanyGate.tsx';
export default function Jobs() { return <SafeAreaView edges={['top']} style={{ flex: 1 }}><CompanyGate><JobsList side="company" /></CompanyGate></SafeAreaView>; }
