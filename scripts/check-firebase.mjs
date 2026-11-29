import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPrivateKey } from 'node:crypto';

export function readFirebaseCredentials(file, expectedProject) {
  const key = JSON.parse(readFileSync(file, 'utf8'));
  if (key.type !== 'service_account' || !key.project_id || !key.client_email || !key.private_key)
    throw new Error('Expected a Firebase service-account JSON, not google-services.json.');
  if (createPrivateKey(key.private_key).asymmetricKeyType !== 'rsa')
    throw new Error('The service-account private key must be an RSA key.');
  if (expectedProject && key.project_id !== expectedProject)
    throw new Error(
      'The server key and Android application belong to different Firebase projects.',
    );
  return key;
}

export async function checkFirebase(file, expectedProject) {
  const key = readFirebaseCredentials(file, expectedProject);
  const { initializeApp, cert, deleteApp } = await import('firebase-admin/app');
  const { getMessaging } = await import('firebase-admin/messaging');
  const app = initializeApp({ credential: cert(key), projectId: key.project_id }, 'partyup-check');
  try {
    // validate_only: checks credentials, API and FCM permission without delivering a message.
    await getMessaging(app).send(
      {
        topic: 'partyup-configuration-check',
        notification: {
          title: 'PartyUp configuration check',
          body: 'Validation only; no notification will be delivered.',
        },
      },
      true,
    );
    return { projectId: key.project_id, credentialsValid: true, fcmValidationPassed: true };
  } finally {
    await deleteApp(app);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const file = process.argv[2] || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (!file) throw new Error('Specify the service-account JSON path.');
    const projectFile = resolve('push-project.json');
    const expectedProject =
      process.argv[3] ||
      (existsSync(projectFile)
        ? JSON.parse(readFileSync(projectFile, 'utf8')).projectId
        : undefined);
    const result = await checkFirebase(resolve(file), expectedProject);
    console.log(JSON.stringify(result));
    console.log(
      'FCM validation passed. No notification was sent. Test a real phone after installing the APK.',
    );
  } catch (error) {
    // Never print the credential, access token, SDK error payload or request headers.
    const code =
      typeof error.code === 'string' && /^[\w/-]+$/.test(error.code)
        ? error.code
        : 'configuration-check-failed';
    console.error(
      'Firebase check failed (' +
        code +
        '). Check the JSON file, project match, system clock, network access, enabled FCM API and service-account permissions.',
    );
    process.exitCode = 1;
  }
}
