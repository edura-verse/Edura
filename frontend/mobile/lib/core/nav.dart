/// The menu, copied from the website's sidebar (frontend/web/app/(app)/nav-config.ts): same groups,
/// names and order, as an administrator sees it. Keep the two in step.
/// [route] is set when the screen is in the app; the rest open on the website for now.
/// In the auth phase, items are filtered by the permissions in `GET /v1/auth/me`, as `visible()`
/// does on the website. Hiding an item is only tidiness: the backend still checks every request.
class NavItem {
  const NavItem(this.label, [this.route]);
  final String label;
  final String? route;
}

class NavGroup {
  const NavGroup(this.label, this.icon, this.items);
  final String label;
  final String icon;
  final List<NavItem> items;
}

const nav = [
  NavGroup('Academics', 'book', [
    NavItem('Classes & Year Groups'),
    NavItem('Subjects'),
    NavItem('Academic Periods'),
    NavItem('Calendar'),
    NavItem('Timetables'),
    NavItem('Promotions'),
    NavItem('Attendance'),
    NavItem('Subject Attendance'),
    NavItem('Phones in School'),
    NavItem('Homework'),
    NavItem('Library'),
    NavItem('Courses'),
    NavItem('Pathways'),
    NavItem('Early Literacy'),
    NavItem('Play & Learn'),
    NavItem('Discussions'),
  ]),
  NavGroup('Results', 'chart', [
    NavItem('Results'),
    NavItem('Learning Analytics'),
    NavItem('Gradebook'),
    NavItem('Teacher Remarks'),
    NavItem('Aptitude Ratings'),
    NavItem('Comment Bank'),
    NavItem('Report Settings'),
    NavItem('Assignments & Quizzes'),
  ]),
  NavGroup('People', 'students', [
    NavItem('Students'),
    NavItem('Alumni'),
    NavItem('Student Store'),
    NavItem('Quotes'),
    NavItem('Staff'),
    NavItem('Staff Attendance'),
    NavItem('Users & Roles'),
    NavItem('Roles & Permissions'),
    NavItem('Archived Accounts'),
  ]),
  NavGroup('Communication', 'chat', [
    NavItem('Messages'),
    NavItem('Communications'),
    NavItem('Notifications'),
    NavItem('Review Chats'),
  ]),
  NavGroup('Finance', 'fees', [
    NavItem('Fees'),
    NavItem('Create Vouchers'),
    NavItem('Collect Fee'),
    NavItem('Student Fee Record'),
    NavItem('Fee Structures'),
    NavItem('Fee Adjustments'),
    NavItem('Fee Collectors'),
    NavItem('Financial Overview'),
    NavItem('Income & Expenses'),
  ]),
  NavGroup('Admin', 'settings', [
    NavItem('Settings'),
    NavItem('Organization'),
    NavItem('Campuses'),
    NavItem('Upgrade Plan'),
    NavItem('Incidents'),
    NavItem('Audit Log'),
    NavItem('Requisitions'),
  ]),
  NavGroup('My Account', 'user', [
    NavItem('My Account', '/profile'),
    NavItem('Change Password'),
    NavItem('Security'),
    NavItem('Connected AI Apps'),
  ]),
];
