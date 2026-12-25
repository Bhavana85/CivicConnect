/**
 * CivicConnect: the text of the emails the backend sends.
 *
 * Each function returns the complete text, which is passed to EmailJS as `message`.
 * No text typed by a user (such as their name) is ever put into these emails, so nobody
 * can use the sign-up form to send chosen words to someone else's address.
 *
 * The Kannada text is a draft that has not been reviewed by a native speaker.
 */

'use strict';

function inLanguage(english, kannada, lang) {
  return lang === 'kn' ? `${kannada}\n\n----------\n\n${english}` : english;
}

function verificationCodeMessage({ code, minutes, lang }) {
  const english = [
    'CivicConnect: your verification code',
    '',
    `Your code is: ${code}`,
    '',
    `Enter it on the CivicConnect verification page. It can be used once and expires in ${minutes} minutes.`,
    '',
    'If you did not ask for this code, you can ignore this email. The code cannot be used without the password chosen at sign-up. CivicConnect staff will never ask you for it.',
  ].join('\n');
  const kannada = [
    'ಸಿವಿಕ್‌ಕನೆಕ್ಟ್: ನಿಮ್ಮ ಪರಿಶೀಲನಾ ಕೋಡ್',
    '',
    `ನಿಮ್ಮ ಕೋಡ್: ${code}`,
    '',
    `ಇದನ್ನು ಸಿವಿಕ್‌ಕನೆಕ್ಟ್ ಪರಿಶೀಲನಾ ಪುಟದಲ್ಲಿ ನಮೂದಿಸಿ. ಇದನ್ನು ಒಂದು ಬಾರಿ ಮಾತ್ರ ಬಳಸಬಹುದು ಮತ್ತು ${minutes} ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮುಗಿಯುತ್ತದೆ.`,
    '',
    'ನೀವು ಈ ಕೋಡ್ ಕೇಳದಿದ್ದರೆ ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು. ನೋಂದಣಿ ವೇಳೆ ಆರಿಸಿದ ಪಾಸ್‌ವರ್ಡ್ ಇಲ್ಲದೆ ಈ ಕೋಡ್ ಬಳಸಲಾಗುವುದಿಲ್ಲ.',
  ].join('\n');
  return inLanguage(english, kannada, lang);
}

function accountNoticeMessage({ lang }) {
  const english = [
    'CivicConnect: account notice',
    '',
    'Someone tried to create a CivicConnect account with this email address. Nothing was changed on the account that already exists.',
    '',
    'If it was you, sign in with your existing password. If it was not you, you can ignore this email.',
  ].join('\n');
  const kannada = [
    'ಸಿವಿಕ್‌ಕನೆಕ್ಟ್: ಖಾತೆ ಸೂಚನೆ',
    '',
    'ಯಾರೋ ಈ ಇಮೇಲ್ ವಿಳಾಸದೊಂದಿಗೆ ಸಿವಿಕ್‌ಕನೆಕ್ಟ್ ಖಾತೆ ತೆರೆಯಲು ಪ್ರಯತ್ನಿಸಿದ್ದಾರೆ. ಈಗಾಗಲೇ ಇರುವ ಖಾತೆಯಲ್ಲಿ ಏನೂ ಬದಲಾಗಿಲ್ಲ.',
    '',
    'ಅದು ನೀವೇ ಆಗಿದ್ದರೆ, ನಿಮ್ಮ ಈಗಿನ ಪಾಸ್‌ವರ್ಡ್‌ನಿಂದ ಸೈನ್ ಇನ್ ಮಾಡಿ. ನೀವಲ್ಲದಿದ್ದರೆ ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು.',
  ].join('\n');
  return inLanguage(english, kannada, lang);
}

function passwordResetCodeMessage({ code, minutes, lang }) {
  const english = [
    'CivicConnect: password reset code',
    '',
    `Your code is: ${code}`,
    '',
    `Enter it on the CivicConnect reset page, with the new password you want. It can be used once and expires in ${minutes} minutes.`,
    '',
    'If you did not ask to reset your password, you can ignore this email: your password has not changed. CivicConnect staff will never ask you for this code.',
  ].join('\n');
  const kannada = [
    'ಸಿವಿಕ್‌ಕನೆಕ್ಟ್: ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಕೆ ಕೋಡ್',
    '',
    `ನಿಮ್ಮ ಕೋಡ್: ${code}`,
    '',
    `ಇದನ್ನು ಸಿವಿಕ್‌ಕನೆಕ್ಟ್ ಮರುಹೊಂದಿಕೆ ಪುಟದಲ್ಲಿ, ನೀವು ಬಯಸುವ ಹೊಸ ಪಾಸ್‌ವರ್ಡ್‌ನೊಂದಿಗೆ ನಮೂದಿಸಿ. ಇದನ್ನು ಒಂದು ಬಾರಿ ಮಾತ್ರ ಬಳಸಬಹುದು ಮತ್ತು ${minutes} ನಿಮಿಷಗಳಲ್ಲಿ ಅವಧಿ ಮುಗಿಯುತ್ತದೆ.`,
    '',
    'ನೀವು ಪಾಸ್‌ವರ್ಡ್ ಮರುಹೊಂದಿಸಲು ಕೇಳದಿದ್ದರೆ ಈ ಇಮೇಲ್ ಅನ್ನು ನಿರ್ಲಕ್ಷಿಸಬಹುದು: ನಿಮ್ಮ ಪಾಸ್‌ವರ್ಡ್ ಬದಲಾಗಿಲ್ಲ.',
  ].join('\n');
  return inLanguage(english, kannada, lang);
}

function passwordChangedMessage({ lang }) {
  const english = [
    'CivicConnect: your password was changed',
    '',
    'The password on your CivicConnect account was just changed, and you were signed out everywhere.',
    '',
    'If this was you, no action is needed. If it was not you, use "Forgot password" on the sign-in page right away to choose a new password, and tell the municipal office.',
  ].join('\n');
  const kannada = [
    'ಸಿವಿಕ್‌ಕನೆಕ್ಟ್: ನಿಮ್ಮ ಪಾಸ್‌ವರ್ಡ್ ಬದಲಾಯಿಸಲಾಗಿದೆ',
    '',
    'ನಿಮ್ಮ ಸಿವಿಕ್‌ಕನೆಕ್ಟ್ ಖಾತೆಯ ಪಾಸ್‌ವರ್ಡ್ ಈಗಷ್ಟೇ ಬದಲಾಗಿದೆ ಮತ್ತು ಎಲ್ಲೆಡೆ ನಿಮ್ಮನ್ನು ಸೈನ್ ಔಟ್ ಮಾಡಲಾಗಿದೆ.',
    '',
    'ಇದು ನೀವೇ ಆಗಿದ್ದರೆ ಯಾವುದೇ ಕ್ರಮ ಬೇಕಿಲ್ಲ. ನೀವಲ್ಲದಿದ್ದರೆ, ಸೈನ್ ಇನ್ ಪುಟದಲ್ಲಿ "ಪಾಸ್‌ವರ್ಡ್ ಮರೆತಿರಾ?" ಬಳಸಿ ತಕ್ಷಣ ಹೊಸ ಪಾಸ್‌ವರ್ಡ್ ಆರಿಸಿ.',
  ].join('\n');
  return inLanguage(english, kannada, lang);
}

module.exports = { verificationCodeMessage, accountNoticeMessage, passwordResetCodeMessage, passwordChangedMessage };
