import { NextPage } from 'next';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

import Layout from '@/components/Layout';
import ButtonPrimary from '@/components/Ui/Button/ButtonPrimary/ButtonPrimary';
import IconLike from '@/components/Ui/Icons/IconLike';
import Typography from '@/components/Ui/typography/Typography';
import { sendVerificationEmail } from '@/lib/auth';
import useSession from '@/lib/hook/carrelage/use-session';

const VerifyEmail: NextPage = () => {
    const router = useRouter();
    const { data: sessionData } = useSession({ redirectTo: '/auth/login' });
    const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
    const user = sessionData?.user;

    useEffect(() => {
        if (user?.emailVerified) {
            router.push('/');
        }
    }, [user?.emailVerified, router]);

    const onResend = async () => {
        if (!user) return;
        setStatus('sending');
        const { error } = await sendVerificationEmail({ email: user.email, callbackURL: window.location.origin });
        setStatus(error ? 'error' : 'sent');
    };

    return (
        <Layout>
            <div className="grow flex flex-col w-full py-8 text-onDark-highEmphasis bg-tertiary-dark">
                <div className="w-full max-w-[20rem] flex flex-col mx-auto text-center">
                    <IconLike className="w-12 mx-auto mb-8 fill-[#a738ff]" />
                    <Typography component="condensedHeading5" className="mb-4">
                        Verify your email
                    </Typography>
                    <Typography component="body1" className="mb-8 text-onDark-mediumEmphasis">
                        You need to confirm your email before adding spots, media or clips. Click the link we sent to{' '}
                        {user?.email}.
                    </Typography>
                    <ButtonPrimary
                        onClick={onResend}
                        loading={status === 'sending'}
                        disabled={!user || status === 'sending' || status === 'sent'}
                        fullWidth
                    >
                        {status === 'sent' ? 'Link sent!' : 'Resend link'}
                    </ButtonPrimary>
                    {status === 'error' && (
                        <Typography component="body2" className="mt-4 text-system-error">
                            Couldn't send the email, please try again later.
                        </Typography>
                    )}
                </div>
            </div>
        </Layout>
    );
};

export default VerifyEmail;
