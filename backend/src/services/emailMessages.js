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

module.exports = { verificationCodeMessage, accountNoticeMessage };
