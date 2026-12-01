import { describe, expect, it, vi } from 'vitest';
import { sendOrganizationInvitationEmail } from './invitation-email';

describe('sendOrganizationInvitationEmail', () => {
	it('sends a link to the invitations page without any token', async () => {
		const send = vi.fn().mockResolvedValue({ messageId: 'message' });

		const sent = await sendOrganizationInvitationEmail(
			{
				EMAIL: { send },
				AUTH_EMAIL_FROM: 'noreply@example.test',
				BETTER_AUTH_URL: 'https://app.example.test/'
			},
			{ to: 'invitee@example.test', organizationName: '<Acme & Co>' }
		);

		expect(sent).toBe(true);
		expect(send).toHaveBeenCalledOnce();
		const [message] = send.mock.calls[0];
		expect(message).toMatchObject({ from: 'noreply@example.test', to: 'invitee@example.test' });
		expect(message.text).toContain('https://app.example.test/invitations');
		expect(message.html).toContain('href="https://app.example.test/invitations"');
		expect(message.html).toContain('&lt;Acme &amp; Co&gt;');
		expect(message.html).not.toContain('<Acme');
		expect(message.text).not.toMatch(/token=/);
	});

	it('reports failure when the email service is not configured', async () => {
		expect(
			await sendOrganizationInvitationEmail(
				{ BETTER_AUTH_URL: 'https://app.example.test' },
				{ to: 'invitee@example.test', organizationName: 'Acme' }
			)
		).toBe(false);
	});

	it('reports failure when sending throws', async () => {
		const send = vi.fn().mockRejectedValue(new Error('send failed'));

		expect(
			await sendOrganizationInvitationEmail(
				{
					EMAIL: { send },
					AUTH_EMAIL_FROM: 'noreply@example.test',
					BETTER_AUTH_URL: 'https://app.example.test'
				},
				{ to: 'invitee@example.test', organizationName: 'Acme' }
			)
		).toBe(false);
	});
});
