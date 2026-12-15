import { Redirect } from 'expo-router';
import { useAuth } from '../lib/auth';
import { needsLanguageChoice } from '../i18n';
import { View, ActivityIndicator } from 'react-native';

export default function Index() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#1a1a2e' }}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }

  if (!user && needsLanguageChoice()) return <Redirect href="/(auth)/language" />;
  return <Redirect href={user ? '/(tabs)' : '/(auth)'} />;
}
