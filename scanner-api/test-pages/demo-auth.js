// Shared by the demo "logged-in" pages (account, orders, settings…).
// Runs before the page is shown: without BOTH the demo_session cookie and
// the demo_token in localStorage, the visitor is sent to login.html,
// like a real app would do.
(function () {
  var hasCookie = document.cookie.split('; ').indexOf('demo_session=logged-in') >= 0;
  var hasToken = !!localStorage.getItem('demo_token');
  if (!hasCookie || !hasToken) location.replace('login.html');
})();
