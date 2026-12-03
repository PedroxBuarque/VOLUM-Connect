import React from 'react';
import { StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Dashboard from './src/screens/Dashboard';
import LoginScreen from './src/screens/LoginScreen';
import { AuthProvider, useAuth } from './src/security/authContext';

function Root() {
  const auth = useAuth();

  if (auth.status === 'signedOut') return <LoginScreen mode="login" />;

  const locked = auth.status === 'locked';
  return (
    // Qualquer toque/clique reinicia o contador de inatividade.
    <View style={styles.flex} onStartShouldSetResponderCapture={() => { auth.touch(); return false; }}>
      {/* Mantido montado (a telemetria segue ativa), mas oculto enquanto a sessão estiver bloqueada. */}
      <View style={[styles.flex, locked && styles.hidden]}>
        <Dashboard />
      </View>
      {locked ? (
        <View style={StyleSheet.absoluteFill}>
          <LoginScreen mode="unlock" />
        </View>
      ) : null}
    </View>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <StatusBar style="dark" />
      <Root />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
});
