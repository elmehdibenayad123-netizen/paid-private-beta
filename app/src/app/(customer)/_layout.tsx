import { Tabs } from 'expo-router/js-tabs';
import { tabIcon, tabLabel, tabOptions } from '../../ui/tabs.tsx';

export default function CustomerTabs() {
  return (
    <Tabs screenOptions={{ ...tabOptions, tabBarLabel: tabLabel as any }}>
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home') }} />
      <Tabs.Screen name="requests" options={{ title: 'Requests', tabBarIcon: tabIcon('requests') }} />
      <Tabs.Screen name="jobs" options={{ title: 'Jobs', tabBarIcon: tabIcon('jobs') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('account') }} />
    </Tabs>
  );
}
