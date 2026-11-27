// Clé factice pour tous les tests : sans elle, le SDK Anthropic 1.x cherche
// des identifiants (profils, fédération) quand une Lambda est chargée.
// Aucun test n'appelle l'API réelle (fetch intercepté ou modules simulés).
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'sk-ant-test';
