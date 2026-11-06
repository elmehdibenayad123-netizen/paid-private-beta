import { SafeAreaView } from 'react-native-safe-area-context';
import { ProfileScreen } from '../../features/account/ProfileScreen.tsx';
export default function Profile() { return <SafeAreaView edges={['top']} style={{ flex: 1 }}><ProfileScreen workspace="customer" /></SafeAreaView>; }
