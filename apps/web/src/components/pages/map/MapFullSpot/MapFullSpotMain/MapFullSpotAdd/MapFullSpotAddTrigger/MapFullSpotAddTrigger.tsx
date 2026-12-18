import { useRouter } from 'next/router';
import React from 'react';

import IconClips from '@/components/Ui/Icons/IconClips';
import IconMedia from '@/components/Ui/Icons/IconMedia';
import IconPlus from '@/components/Ui/Icons/IconPlus';
import Typography from '@/components/Ui/typography/Typography';
import useSession from '@/lib/hook/carrelage/use-session';
import { useFullSpotSelectedTab } from '@/lib/hook/queryState';
import { FullSpotTab } from '@/store/map';

import MapFullSpotAddTriggerTooltip from './MapFullSpotAddTriggerTooltip';

const MapFullSpotAddTrigger = () => {
    const router = useRouter();
    const { data: sessionData } = useSession();
    const [, selectFullSpotTab] = useFullSpotSelectedTab();
    const isConnected = sessionData != null;

    const onTabSelect = (tab: FullSpotTab) => {
        selectFullSpotTab(tab);
    };

    const handleAddClick = (tab: FullSpotTab, close: () => void) => {
        if (!isConnected) {
            router.push('/auth/login');
        } else if (!sessionData.user.emailVerified) {
            router.push('/auth/verify-email');
        } else {
            onTabSelect(tab);
        }
        close();
    };

    const handleAddMediaClick = (close: () => void) => handleAddClick('addMedia', close);

    const handleAddClipClick = (close: () => void) => handleAddClick('addClip', close);

    return (
        <MapFullSpotAddTriggerTooltip
            render={({ close }) => (
                <>
                    <button
                        className="flex items-center w-full py-2 px-4 text-left text-onDark-highEmphasis border-b border-onDark-divider hover:bg-tertiary-medium last-of-type:border-b-0 [&_.krak-icon]:w-5 [&_.krak-icon]:mr-2 [&_.krak-icon]:fill-onDark-highEmphasis"
                        onClick={() => handleAddMediaClick(close)}
                    >
                        <IconMedia />
                        <Typography component="button">Add media</Typography>
                    </button>
                    <button
                        className="flex items-center w-full py-2 px-4 text-left text-onDark-highEmphasis border-b border-onDark-divider hover:bg-tertiary-medium last-of-type:border-b-0 [&_.krak-icon]:w-5 [&_.krak-icon]:mr-2 [&_.krak-icon]:fill-onDark-highEmphasis"
                        onClick={() => handleAddClipClick(close)}
                    >
                        <IconClips />
                        <Typography component="button">Add clip</Typography>
                    </button>
                </>
            )}
        >
            <button className="flex items-center justify-center ml-auto p-1 border border-primary-100 rounded [&_.icon-plus]:w-6 [&_.icon-plus]:fill-primary-100 hover:[&_.icon-plus]:fill-primary-80">
                <IconPlus />
            </button>
        </MapFullSpotAddTriggerTooltip>
    );
};

export default MapFullSpotAddTrigger;
