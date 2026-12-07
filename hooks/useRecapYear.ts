import { useAppConfig } from '../context/AppConfigProvider';
import { getRecapYear } from '../services/recapService';

/** The year whose recap is on offer right now (December / January), or null. */
export const useRecapYear = (): number | null => {
    const { config } = useAppConfig();
    return config.year_recap ? getRecapYear() : null;
};
