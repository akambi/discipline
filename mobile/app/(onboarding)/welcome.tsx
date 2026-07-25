import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { router } from 'expo-router';

export default function WelcomeScreen() {
  function handleContinue() {
    router.replace('/(onboarding)/objectifs');
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.emoji}>👋</Text>
        <Text style={styles.title}>Bienvenue</Text>
        <Text style={styles.intro}>
          Discipline est là pour vous aider à rester concentré sur ce qui compte vraiment.
        </Text>

        <View style={styles.step}>
          <Text style={styles.stepTitle}>1. Définissez votre objectif à moyen terme.</Text>
          <Text style={styles.stepBody}>
            Plus il est précis et intentionnel, plus nos recommandations seront pertinentes.
          </Text>
        </View>

        <View style={styles.step}>
          <Text style={styles.stepTitle}>2. Recevez des suggestions personnalisées.</Text>
          <Text style={styles.stepBody}>
            En fonction de votre objectif, nous vous suggérerons des tâches à réaliser. Vous êtes
            libre de les accepter, de les modifier ou de les ignorer.
          </Text>
        </View>

        <View style={styles.step}>
          <Text style={styles.stepTitle}>3. Ajoutez vos tâches en attente.</Text>
          <Text style={styles.stepBody}>
            Pensez également à renseigner les tâches que vous devez déjà accomplir. Nous pourrons
            ainsi les prioriser automatiquement en fonction de votre objectif et vous aider à
            avancer plus efficacement, sans vous disperser.
          </Text>
        </View>

        <Text style={styles.outro}>Des choix qui vous ressemblent, jour après jour.</Text>

        <TouchableOpacity style={styles.btn} onPress={handleContinue}>
          <Text style={styles.btnText}>Continuer</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#1a1a2e' },
  content:   { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 32, paddingVertical: 48 },
  emoji:     { fontSize: 48, textAlign: 'center', marginBottom: 16 },
  title:     { fontSize: 24, fontWeight: '700', color: '#fff', textAlign: 'center', marginBottom: 12, lineHeight: 32 },
  intro:     { fontSize: 14, color: '#aaa', textAlign: 'center', marginBottom: 28, lineHeight: 20 },
  step:      { marginBottom: 20 },
  stepTitle: { fontSize: 15, fontWeight: '700', color: '#fff', marginBottom: 4, lineHeight: 20 },
  stepBody:  { fontSize: 14, color: '#aaa', lineHeight: 20 },
  outro:     { fontSize: 14, color: '#6c63ff', fontWeight: '600', textAlign: 'center', marginTop: 8, marginBottom: 28, lineHeight: 20 },
  btn: {
    backgroundColor: '#6c63ff', borderRadius: 12,
    paddingVertical: 18, alignItems: 'center', marginBottom: 12,
  },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
