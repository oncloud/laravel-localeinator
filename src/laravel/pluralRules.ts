/**
 * Laravel v13.49.0 MessageSelector locale rules (not Intl/CLDR rules).
 * Upstream: laravel/framework c784622ee7ca60c909fe97bd02acbd26bc1df6ac,
 * src/Illuminate/Translation/MessageSelector.php (MIT).
 * Upstream attributes its plural rules to Zend Framework (2010-09-25),
 * copyright (c) 2005-2010 Zend Technologies USA Inc., under the new BSD license.
 */
type PluralRule = (number: number, mod10: number, mod100: number) => number;

const groups: ReadonlyArray<readonly [string, PluralRule]> = [
    ['af af_ZA bn bn_BD bn_IN bg bg_BG ca ca_AD ca_ES ca_FR ca_IT da da_DK de de_AT de_BE de_CH de_DE de_LI de_LU el el_CY el_GR en en_AG en_AU en_BW en_CA en_DK en_GB en_HK en_IE en_IN en_NG en_NZ en_PH en_SG en_US en_ZA en_ZM en_ZW eo eo_US es es_AR es_BO es_CL es_CO es_CR es_CU es_DO es_EC es_ES es_GT es_HN es_MX es_NI es_PA es_PE es_PR es_PY es_SV es_US es_UY es_VE et et_EE eu eu_ES eu_FR fa fa_IR fi fi_FI fo fo_FO fur fur_IT fy fy_DE fy_NL gl gl_ES gu gu_IN ha ha_NG he he_IL hu hu_HU is is_IS it it_CH it_IT ku ku_TR lb lb_LU ml ml_IN mn mn_MN mr mr_IN nah nb nb_NO ne ne_NP nl nl_AW nl_BE nl_NL nn nn_NO no om om_ET om_KE or or_IN pa pa_IN pa_PK pap pap_AN pap_AW pap_CW ps ps_AF pt pt_BR pt_PT so so_DJ so_ET so_KE so_SO sq sq_AL sq_MK sv sv_FI sv_SE sw sw_KE sw_TZ ta ta_IN ta_LK te te_IN tk tk_TM ur ur_IN ur_PK zu zu_ZA', (n, a, b) => n === 1 ? 0 : 1],
    ['am am_ET bh fil fil_PH fr fr_BE fr_CA fr_CH fr_FR fr_LU gun hi hi_IN hy hy_AM ln ln_CD mg mg_MG nso nso_ZA ti ti_ER ti_ET wa wa_BE xbr', (n, a, b) => n === 0 || n === 1 ? 0 : 1],
    ['be be_BY bs bs_BA hr hr_HR ru ru_RU ru_UA sr sr_ME sr_RS uk uk_UA', (n, a, b) => a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? 1 : 2],
    ['cs cs_CZ sk sk_SK', (n, a, b) => n === 1 ? 0 : n >= 2 && n <= 4 ? 1 : 2],
    ['ga ga_IE', (n, a, b) => n === 1 ? 0 : n === 2 ? 1 : 2],
    ['lt lt_LT', (n, a, b) => a === 1 && b !== 11 ? 0 : a >= 2 && (b < 10 || b >= 20) ? 1 : 2],
    ['sl sl_SI', (n, a, b) => b === 1 ? 0 : b === 2 ? 1 : b === 3 || b === 4 ? 2 : 3],
    ['mk mk_MK', (n, a, b) => a === 1 ? 0 : 1],
    ['mt mt_MT', (n, a, b) => n === 1 ? 0 : n === 0 || b > 1 && b < 11 ? 1 : b > 10 && b < 20 ? 2 : 3],
    ['lv lv_LV', (n, a, b) => n === 0 ? 0 : a === 1 && b !== 11 ? 1 : 2],
    ['pl pl_PL', (n, a, b) => n === 1 ? 0 : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 1 : 2],
    ['cy cy_GB', (n, a, b) => n === 1 ? 0 : n === 2 ? 1 : n === 8 || n === 11 ? 2 : 3],
    ['ro ro_RO', (n, a, b) => n === 1 ? 0 : n === 0 || b > 0 && b < 20 ? 1 : 2],
    ['ar ar_AE ar_BH ar_DZ ar_EG ar_IN ar_IQ ar_JO ar_KW ar_LB ar_LY ar_MA ar_OM ar_QA ar_SA ar_SD ar_SS ar_SY ar_TN ar_YE', (n, a, b) => n === 0 ? 0 : n === 1 ? 1 : n === 2 ? 2 : b >= 3 && b <= 10 ? 3 : b >= 11 && b <= 99 ? 4 : 5],
];

const rules = new Map<string, PluralRule>();
for (const [locales, rule] of groups) {
    for (const locale of locales.split(' ')) rules.set(locale, rule);
}

export const getLaravelPluralIndex = (locale: string, count: number): number => {
    const number = Math.abs(count);
    const integer = Math.trunc(number);
    // Laravel intentionally recognizes exact locale names such as en_US.
    // Unknown names, including en-US, use its default first form.
    return rules.get(locale)?.(number, integer % 10, integer % 100) ?? 0;
};

